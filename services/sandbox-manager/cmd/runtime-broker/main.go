// runtime-broker accepts runs from services and gives them to workers. In Phase 4A it runs in dev and
// test only and listens on loopback (ADR-0051 decision 9).
//
//	runtime-broker migrate   applies the runtime schema as its owner
//	runtime-broker           serves
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/broker"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/outbox"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workerlink"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/migrations"
)

const version = "0.1.0"

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	var err error
	switch {
	case len(os.Args) == 2 && os.Args[1] == "migrate":
		err = migrate(ctx, log)
	case len(os.Args) == 1:
		err = serve(ctx, log)
	default:
		err = errors.New("usage: runtime-broker [migrate]")
	}
	if err != nil {
		log.Error("stopped", "cause", err.Error())
		os.Exit(1)
	}
}

// open connects to the database. The address may hold a password, so errors do not repeat it.
func open(ctx context.Context, variable string, connections int32) (*pgxpool.Pool, error) {
	config, err := pgxpool.ParseConfig(os.Getenv(variable))
	if err != nil || os.Getenv(variable) == "" {
		return nil, fmt.Errorf("%s is not a database address", variable)
	}
	config.MaxConns = connections
	return pgxpool.NewWithConfig(ctx, config)
}

func migrate(ctx context.Context, log *slog.Logger) error {
	db, err := open(ctx, "RUNTIME_OWNER_DATABASE_URL", 1)
	if err != nil {
		return err
	}
	defer db.Close()
	n, err := store.Migrate(ctx, db, migrations.Files)
	if err == nil {
		log.Info("migrated", "applied", n)
	}
	return err
}

// keysAddress refuses an address from which somebody on the way could hand out other keys.
func keysAddress(address string) error {
	u, err := url.Parse(address)
	if err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil {
		return nil
	}
	if err == nil && u.Scheme == "http" {
		if ip := net.ParseIP(u.Hostname()); ip != nil && ip.IsLoopback() || u.Hostname() == "localhost" {
			return nil
		}
	}
	return errors.New("RUNTIME_JWKS_URL has to be an https address, or an http one on this machine")
}

func serve(ctx context.Context, log *slog.Logger) error {
	stage := devfile.Stage(os.Getenv("AGENTFORGE_ENV"))
	if err := devfile.Allowed(stage); err != nil {
		return err
	}
	listen := os.Getenv("RUNTIME_LISTEN")
	if listen == "" {
		listen = "127.0.0.1:7410"
	}
	if err := workerlink.Loopback("http://" + listen); err != nil {
		return err
	}
	if err := keysAddress(os.Getenv("RUNTIME_JWKS_URL")); err != nil {
		return err
	}
	who, err := auth.New(stage, os.Getenv("RUNTIME_ISSUER"), auth.NewKeys(os.Getenv("RUNTIME_JWKS_URL")), os.Getenv("RUNTIME_DIRECTORY"))
	if err != nil {
		return err
	}
	decisions, err := policy.NewStaticDevVerifier(stage, os.Getenv("RUNTIME_DECISIONS"))
	if err != nil {
		return err
	}
	db, err := open(ctx, "RUNTIME_DATABASE_URL", 10)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := store.Current(ctx, db, migrations.Files); err != nil {
		return err
	}
	s := store.New(db, version)
	lost, release, err := s.Alone(ctx)
	if err != nil {
		return err
	}
	defer release()
	ctx, stop := context.WithCancelCause(ctx)
	defer stop(nil)
	go func() {
		select {
		case <-lost:
			stop(errors.New("the lock of the broker was lost"))
		case <-ctx.Done():
		}
	}()
	relay, err := publish(ctx, stage, log)
	if err != nil {
		return err
	}
	defer relay()
	b, err := broker.Start(ctx, broker.Config{Store: s, Policy: decisions, Log: log})
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", listen)
	if err != nil {
		b.Close()
		return err
	}
	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)
	server := &http.Server{Handler: broker.Handler(b, who, 0), Protocols: protocols, ReadHeaderTimeout: 5 * time.Second}
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	log.Info("serving", "address", listener.Addr().String(), "stage", stage, "version", version)
	select {
	case err = <-failed:
	case <-ctx.Done():
		if cause := context.Cause(ctx); !errors.Is(cause, context.Canceled) {
			err = cause
		}
	}
	// The engine stops first, which ends the streams of workers. Other calls have 10 seconds.
	b.Close()
	closing, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if server.Shutdown(closing) != nil {
		server.Close()
	}
	return err
}

// publish starts the relay if an address for it is there. Without one, events wait in the outbox.
func publish(ctx context.Context, stage devfile.Stage, log *slog.Logger) (stop func(), err error) {
	address := os.Getenv("RUNTIME_NATS_URL")
	if address == "" {
		log.Warn("RUNTIME_NATS_URL is not set: events stay in the outbox")
		return func() {}, nil
	}
	db, err := open(ctx, "RUNTIME_RELAY_DATABASE_URL", 2)
	if err != nil {
		return nil, err
	}
	nc, err := nats.Connect(address, nats.Name("runtime-relay"), nats.MaxReconnects(-1))
	if err != nil {
		db.Close()
		return nil, errors.New("RUNTIME_NATS_URL cannot be reached")
	}
	js, err := jetstream.New(nc)
	if err != nil {
		nc.Close()
		db.Close()
		return nil, err
	}
	r := &outbox.Relay{DB: db, JS: js, Env: string(stage), Log: log, Attempts: 10, Pause: 5 * time.Minute}
	ctx, cancel := context.WithCancel(ctx)
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		r.Run(ctx)
	}()
	return func() {
		cancel()
		<-ended
		nc.Close()
		db.Close()
	}, nil
}
