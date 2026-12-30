// forge-worker runs what the broker gives it on this machine. It calls the broker, never the other
// way round. Its local backend is trusted execution without isolation.
package main

import (
	"context"
	"errors"
	"flag"
	"io"
	"log/slog"
	"math/rand/v2"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workerlink"
)

const version = "forge-worker/0.1.0"

type list []string

func (l *list) String() string     { return strings.Join(*l, ",") }
func (l *list) Set(s string) error { *l = append(*l, s); return nil }

func main() {
	supervisor.Handle() // This program is also the supervisor of its runs.
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, log); err != nil {
		log.Error("stopped", "cause", err.Error())
		os.Exit(1)
	}
}

func run(ctx context.Context, log *slog.Logger) error {
	var roots, path list
	kind := flag.String("backend", "", "local or fake")
	address := flag.String("broker", "http://127.0.0.1:7410", "the broker, on this machine")
	state := flag.String("state", "", "a folder for the worker's journal, artifacts and homes of processes")
	flag.Var(&roots, "root", "a directory for local workspaces; may be repeated; there is no default")
	flag.Var(&path, "path", "a directory with programs; may be repeated")
	flag.Parse()
	// The credential is not an argument, since others can read those of a process.
	credential := os.Getenv("FORGE_WORKER_CREDENTIAL")
	os.Unsetenv("FORGE_WORKER_CREDENTIAL")
	if len(credential) < 32 {
		return errors.New("FORGE_WORKER_CREDENTIAL has to have at least 32 characters")
	}
	if !filepath.IsAbs(*state) || flag.NArg() > 0 {
		return errors.New("name a folder with -state, as an absolute path")
	}
	if err := workerlink.Loopback(*address); err != nil {
		return err
	}
	var adapter interface {
		backend.Adapter
		io.Closer
	}
	var err error
	switch domain.Kind(*kind) {
	case domain.Local:
		adapter, err = local.New(local.Config{Stage: devfile.Stage(os.Getenv("AGENTFORGE_ENV")), State: *state, Roots: roots, Path: path, Build: version, Log: log})
	case domain.Fake:
		adapter, err = fake.New(*state, fake.Report(domain.TrustedLocalNone))
	default:
		err = errors.New("-backend is local or fake")
	}
	if err != nil {
		return err
	}
	defer adapter.Close()
	// A connection that breaks stops nothing. The broker asks what became of its runs.
	for failures := 0; ctx.Err() == nil; {
		began := time.Now()
		err := connect(ctx, *address, credential, adapter)
		if ctx.Err() != nil {
			break
		}
		if time.Since(began) > time.Minute {
			failures = 0
		}
		failures++
		pause := min(500*time.Millisecond<<min(failures, 6), 15*time.Second)
		pause = pause/2 + rand.N(pause/2)
		log.Warn("the connection to the broker ended", "cause", err, "again_in_ms", pause.Milliseconds())
		select {
		case <-time.After(pause):
		case <-ctx.Done():
		}
	}
	return nil
}

func connect(ctx context.Context, address, credential string, adapter backend.Adapter) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	stream, closeStream, err := workerlink.Dial(ctx, address, credential)
	if err != nil {
		return err
	}
	defer closeStream()
	return workerlink.Serve(ctx, stream, adapter, 0)
}
