package store_test

import (
	"context"
	"errors"
	"io/fs"
	"net"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/pgtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/migrations"
)

func TestMigrations(t *testing.T) {
	db := pgtest.New(t)
	ctx := t.Context()
	if n, err := store.Migrate(ctx, db.Owner, migrations.Files); n != 0 || err != nil {
		t.Errorf("a second time: %d applied, %v", n, err)
	}
	if err := store.Current(ctx, db.Runtime, migrations.Files); err != nil {
		t.Errorf("the broker's own check: %v", err)
	}
	copied := func() fstest.MapFS {
		files := fstest.MapFS{}
		names, _ := fs.Glob(migrations.Files, "*.sql")
		for _, name := range names {
			content, err := fs.ReadFile(migrations.Files, name)
			if err != nil {
				t.Fatal(err)
			}
			files[name] = &fstest.MapFile{Data: content}
		}
		return files
	}
	changed := copied()
	changed["0001_runtime_foundation.sql"].Data = append(changed["0001_runtime_foundation.sql"].Data, "-- "...)
	if _, err := store.Migrate(ctx, db.Owner, changed); err == nil {
		t.Error("a migration that was changed after it was applied is accepted")
	}
	more := copied()
	more["0007_more.sql"] = &fstest.MapFile{Data: []byte("CREATE TABLE runtime.more(id int); SELECT 1/0")}
	if err := store.Current(ctx, db.Runtime, more); err == nil {
		t.Error("a pending migration is not noticed")
	}
	if _, err := store.Migrate(ctx, db.Owner, more); err == nil {
		t.Error("a migration that fails is accepted")
	}
	var left bool
	if err := db.Owner.QueryRow(ctx, "SELECT to_regclass('runtime.more') IS NOT NULL").Scan(&left); err != nil || left {
		t.Errorf("a failed migration left something: %v, %v", left, err)
	}
	fewer := copied()
	delete(fewer, "0006_run_inputs.sql")
	if err := store.Current(ctx, db.Runtime, fewer); err == nil {
		t.Error("an older build accepts a newer database")
	}
	gap := copied()
	gap["0008_gap.sql"] = &fstest.MapFile{Data: []byte("SELECT 1")}
	if _, err := store.Migrate(ctx, db.Owner, gap); err == nil {
		t.Error("a gap in the numbers is accepted")
	}
}

func denied(t *testing.T, what string, err error) {
	t.Helper()
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "42501" {
		t.Errorf("%s: %v instead of a missing right", what, err)
	}
}

// What the two roles may do comes from the database, whatever the program does.
func TestRoles(t *testing.T) {
	db := pgtest.New(t)
	ctx := t.Context()
	var open []string
	rows, err := db.Owner.Query(ctx, `SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=relnamespace
 WHERE nspname='runtime' AND relkind='r' AND NOT (relrowsecurity AND relforcerowsecurity) ORDER BY 1`)
	if err == nil {
		open, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if got := strings.Join(open, " "); err != nil || got != "migrations tenant_scopes" {
		t.Errorf("tables without row-level security: %s, %v", got, err)
	}
	rows, err = db.Owner.Query(ctx, `SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=relnamespace
 WHERE nspname='runtime' AND relkind='r' AND coalesce(obj_description(c.oid),'') !~ '^C[0-4]\. ' ORDER BY 1`)
	if err == nil {
		open, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil || len(open) != 0 {
		t.Errorf("tables without a data class: %v, %v", open, err)
	}
	tables := []string{"backends", "used_decisions", "local_authorizations", "workspaces", "workspace_holds", "runs", "run_attempts", "run_events",
		"artifacts", "cleanup_reports", "run_settlements", "settlement_findings", "tenant_scopes", "migrations", "outbox_events"}
	for _, table := range append(tables, "run_inputs") {
		if table != "run_inputs" { // The one from which it deletes.
			_, err := db.Runtime.Exec(ctx, "DELETE FROM runtime."+table)
			denied(t, "the broker deletes from "+table, err)
		}
		if table != "migrations" && table != "outbox_events" {
			_, err = db.Relay.Exec(ctx, "SELECT * FROM runtime."+table)
			denied(t, "the relay reads "+table, err)
		}
		_, err = db.Relay.Exec(ctx, "DELETE FROM runtime."+table)
		denied(t, "the relay deletes from "+table, err)
	}
	for _, change := range []string{
		"runs SET tenant_id=tenant_id", "runs SET project_id=project_id", "runs SET principal_id=principal_id", "runs SET spec=spec",
		"runs SET spec_hash=spec_hash", "run_attempts SET fencing_token=1", "run_attempts SET decision_id=decision_id",
		"run_events SET payload=payload", "used_decisions SET used_for=used_for", "cleanup_reports SET report=report",
		"workspaces SET trust='trusted'", "workspace_holds SET reason='x'", "local_authorizations SET root_path='/x'", "backends SET kind='local'",
		"run_settlements SET reason='x'", "run_settlements SET statement=statement", "settlement_findings SET finding='ended'",
		"run_inputs SET content='x'",
	} {
		_, err := db.Runtime.Exec(ctx, "UPDATE runtime."+change)
		denied(t, "the broker does UPDATE "+change, err)
	}
	_, err = db.Runtime.Exec(ctx, "SELECT * FROM runtime.outbox_events")
	denied(t, "the broker reads the outbox", err)
	_, err = db.Relay.Exec(ctx, "UPDATE runtime.outbox_events SET event='{}'")
	denied(t, "the relay changes an event", err)
	_, err = db.Relay.Exec(ctx, "INSERT INTO runtime.outbox_events(id,tenant_id,event) VALUES(gen_random_uuid(),gen_random_uuid(),'{}')")
	denied(t, "the relay adds an event", err)
	_, err = db.Runtime.Exec(ctx, "CREATE TABLE runtime.x(id int)")
	denied(t, "the broker makes a table", err)
}

func register(ctx context.Context, tx *store.Tx, name string) (store.Backend, error) {
	return tx.Register(ctx, name, domain.Fake, "worker:"+name, domain.Registration{
		Build: "test", JournalID: "jnl", Capabilities: fake.Report(domain.TrustedLocalNone),
	})
}

// Row-level security holds even for a query that forgets the tenant.
func TestTenants(t *testing.T) {
	db := pgtest.New(t)
	ctx := t.Context()
	s := store.New(db.Runtime, "test")
	one, two := domain.NewID(domain.Tenant), domain.NewID(domain.Tenant)
	var theirs store.Backend
	for _, tenant := range []string{one, two} {
		err := s.In(ctx, tenant, func(tx *store.Tx) (err error) {
			theirs, err = register(ctx, tx, "same-name")
			if err != nil {
				return err
			}
			w := store.Workspace{
				ID: domain.NewID(domain.Workspace), Project: domain.NewID(domain.Project), Backend: theirs.ID, Trust: domain.Trusted, IdleTTL: time.Minute,
				CreatedBy: "usr", Key: "the same key for both", RequestHash: "sha256:" + strings.Repeat("ab", 32), Correlation: "req", Traceparent: "00",
			}
			return tx.AddWorkspace(ctx, &w)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	count := func(q interface {
		QueryRow(context.Context, string, ...any) pgx.Row
	}, table string) (n int) {
		if err := q.QueryRow(ctx, "SELECT count(*) FROM runtime."+table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	for _, table := range []string{"backends", "workspaces"} {
		if n := count(db.Runtime, table); n != 0 {
			t.Errorf("%s without a tenant: %d rows", table, n)
		}
		err := s.In(ctx, one, func(tx *store.Tx) error {
			if n := count(tx, table); n != 1 {
				t.Errorf("%s of one tenant: %d rows", table, n)
			}
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	err := s.In(ctx, one, func(tx *store.Tx) error {
		_, err := tx.Backend(ctx, theirs.ID, false)
		if !errors.Is(err, pgx.ErrNoRows) {
			t.Errorf("the backend of another tenant: %v", err)
		}
		_, err = tx.Exec(ctx, "UPDATE runtime.backends SET status='degraded'")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	var changed int
	if err := db.Owner.QueryRow(ctx, "SELECT count(*) FROM runtime.backends WHERE status='degraded'").Scan(&changed); err != nil || changed != 1 {
		t.Errorf("an update without a condition changed %d rows, %v", changed, err)
	}
	// The tenant of one transaction is not that of the next one on the same connection.
	var scope *string
	if err := db.Runtime.QueryRow(ctx, "SELECT runtime.scope()::text").Scan(&scope); err != nil || scope != nil {
		t.Errorf("a scope is left: %v, %v", scope, err)
	}
	if err := s.In(ctx, "not a tenant", func(*store.Tx) error { return nil }); !domain.Is(err, domain.Invalid) {
		t.Errorf("a wrong tenant: %v", err)
	}
}

// Two changes from the same version: one wins, and the other one changes nothing.
func TestVersions(t *testing.T) {
	db := pgtest.New(t)
	ctx := t.Context()
	s := store.New(db.Runtime, "test")
	tenant := domain.NewID(domain.Tenant)
	var w store.Workspace
	err := s.In(ctx, tenant, func(tx *store.Tx) error {
		b, err := register(ctx, tx, "one")
		if err != nil {
			return err
		}
		w = store.Workspace{
			ID: domain.NewID(domain.Workspace), Project: domain.NewID(domain.Project), Backend: b.ID, Trust: domain.Trusted, IdleTTL: time.Minute,
			CreatedBy: "usr", Key: "sixteen characters", RequestHash: "sha256:" + strings.Repeat("ab", 32), Correlation: "req", Traceparent: "00",
		}
		return tx.AddWorkspace(ctx, &w)
	})
	if err != nil {
		t.Fatal(err)
	}
	stale := w
	if err := s.In(ctx, tenant, func(tx *store.Tx) error { return tx.MoveWorkspace(ctx, &w, "W2", "") }); err != nil {
		t.Fatal(err)
	}
	err = s.In(ctx, tenant, func(tx *store.Tx) error { return tx.MoveWorkspace(ctx, &stale, "W13", domain.BackendUnavailable) })
	if !domain.Is(err, domain.PreconditionFailed) {
		t.Errorf("a change of an old version: %v", err)
	}
	err = s.In(ctx, tenant, func(tx *store.Tx) error {
		if w, err = tx.Workspace(ctx, w.ID); err != nil {
			return err
		}
		if w.State != statemachine.WorkspaceProvisioning || w.LastSeq != 2 {
			t.Errorf("it is %s with %d events", w.State, w.LastSeq)
		}
		return tx.MoveWorkspace(ctx, &w, "W9", "")
	})
	if !domain.Is(err, domain.InvalidTransition) {
		t.Errorf("an illegal transition: %v", err)
	}
}

// farewell calls a function before a connection says goodbye to the server.
type farewell struct {
	net.Conn
	before func()
}

func (f farewell) Write(b []byte) (int, error) {
	if len(b) > 0 && b[0] == 'X' { // The message Terminate.
		f.before()
	}
	return f.Conn.Write(b)
}

// The lock is free before the connection closes. The server notices the close only later, and until then
// it would refuse the next broker.
func TestAloneGivesTheLockBack(t *testing.T) {
	db := pgtest.New(t)
	held := make(chan int, 100)
	config := db.Runtime.Config()
	dial := config.ConnConfig.DialFunc
	config.ConnConfig.DialFunc = func(ctx context.Context, network, address string) (net.Conn, error) {
		c, err := dial(ctx, network, address)
		return farewell{c, func() {
			n := -1
			if err := db.Owner.QueryRow(context.Background(), `SELECT count(*) FROM pg_locks WHERE locktype='advisory'
 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`).Scan(&n); err != nil {
				t.Error(err)
			}
			held <- n
		}}, err
	}
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	_, release, err := store.New(pool, "test").Alone(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	release()
	select {
	case n := <-held:
		if n != 0 {
			t.Errorf("%d locks were held when the connection closed", n)
		}
	default:
		t.Error("the connection has not closed")
	}
}

func TestAlone(t *testing.T) {
	db := pgtest.New(t)
	ctx := t.Context()
	s := store.New(db.Runtime, "test")
	_, release, err := s.Alone(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.Alone(ctx); !domain.Is(err, domain.Conflict) {
		t.Errorf("a second broker: %v", err)
	}
	release()
	lost, release, err := s.Alone(ctx)
	if err != nil {
		t.Fatalf("after the first one has ended: %v", err)
	}
	defer release()
	if _, err := db.Owner.Exec(ctx, `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype='advisory'
 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`); err != nil {
		t.Fatal(err)
	}
	select {
	case <-lost:
	case <-time.After(10 * time.Second):
		t.Error("nobody noticed that the lock is lost")
	}
}
