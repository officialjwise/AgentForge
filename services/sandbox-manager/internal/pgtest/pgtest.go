// Package pgtest gives a test a database of its own with the runtime schema. It needs a disposable
// PostgreSQL server: RUNTIME_TEST_DATABASE_URL is the address of its superuser.
package pgtest

import (
	"context"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/migrations"
)

// Database has a pool per role, and the addresses for programs that connect by themselves.
type Database struct {
	Owner, Runtime, Relay          *pgxpool.Pool
	OwnerURL, RuntimeURL, RelayURL string
}

// password is that of the two roles on the disposable server.
const password = "synthetic-test-password"

// New makes the database and drops it after the test. Without a server the test is skipped, except
// where RUNTIME_TEST_REQUIRED is set, as in CI.
func New(t testing.TB) Database {
	t.Helper()
	address := os.Getenv("RUNTIME_TEST_DATABASE_URL")
	if address == "" {
		if os.Getenv("RUNTIME_TEST_REQUIRED") != "" {
			t.Fatal("RUNTIME_TEST_DATABASE_URL is not set")
		}
		t.Skip("NOT RUN: RUNTIME_TEST_DATABASE_URL is not set")
	}
	ctx := context.Background()
	server, err := pgx.Connect(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Close(ctx) })
	run := func(sql string) {
		t.Helper()
		if _, err := server.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	roles, err := os.ReadFile("../../dev/roles.sql")
	if err != nil {
		t.Fatal(err)
	}
	// Roles belong to the server, and packages are tested at the same time.
	run("SELECT pg_advisory_lock(1)")
	run(string(roles))
	run("ALTER ROLE af_runtime PASSWORD '" + password + "'; ALTER ROLE af_runtime_relay PASSWORD '" + password + "'")
	run("SELECT pg_advisory_unlock(1)")
	name := "rt_" + strings.TrimPrefix(domain.NewID(domain.Run), "run_")
	run("CREATE DATABASE " + name)
	t.Cleanup(func() {
		if _, err := server.Exec(ctx, "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Error(err)
		}
	})
	open := func(role string) *pgxpool.Pool {
		config, err := pgxpool.ParseConfig(address)
		if err != nil {
			t.Fatal(err)
		}
		config.ConnConfig.Database, config.MaxConns = name, 10
		if role != "" {
			config.ConnConfig.User, config.ConnConfig.Password = role, password
		}
		pool, err := pgxpool.NewWithConfig(ctx, config)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		return pool
	}
	d := Database{Owner: open("")}
	if _, err := store.Migrate(ctx, d.Owner, migrations.Files); err != nil {
		t.Fatal(err)
	}
	d.Runtime, d.Relay = open("af_runtime"), open("af_runtime_relay")
	at := func(role string) string {
		u, err := url.Parse(address)
		if err != nil {
			t.Fatal(err)
		}
		u.Path = "/" + name
		if role != "" {
			u.User = url.UserPassword(role, password)
		}
		return u.String()
	}
	d.OwnerURL, d.RuntimeURL, d.RelayURL = at(""), at("af_runtime"), at("af_runtime_relay")
	return d
}
