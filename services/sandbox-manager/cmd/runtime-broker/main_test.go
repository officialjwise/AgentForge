package main

import (
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/natstest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/outbox"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/pgtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// The way of the program itself: migrate makes the stream, and only then does the relay start and
// publish. No test may make the stream here, or a program that forgets it would pass.
func TestEventsLeaveTheProgram(t *testing.T) {
	db := pgtest.New(t)
	address, js := natstest.New(t)
	log := slog.New(slog.DiscardHandler)
	t.Setenv("AGENTFORGE_ENV", "test")
	t.Setenv("RUNTIME_OWNER_DATABASE_URL", db.OwnerURL)
	t.Setenv("RUNTIME_RELAY_DATABASE_URL", db.RelayURL)
	t.Setenv("RUNTIME_NATS_URL", address)

	// An event waits.
	ctx := t.Context()
	err := store.New(db.Runtime, "test").In(ctx, domain.NewID(domain.Tenant), func(tx *store.Tx) error {
		b, err := tx.Register(ctx, "one", domain.Fake, "worker:one", domain.Registration{Build: "test", JournalID: "jnl", Capabilities: fake.Report(domain.TrustedLocalNone)})
		if err != nil {
			return err
		}
		return tx.AddWorkspace(ctx, &store.Workspace{
			ID: domain.NewID(domain.Workspace), Project: domain.NewID(domain.Project), Backend: b.ID, Trust: domain.Trusted, IdleTTL: time.Minute,
			CreatedBy: "usr", Key: "sixteen characters", RequestHash: "sha256:" + strings.Repeat("ab", 32), Correlation: "req_1", Traceparent: "00-1",
		})
	})
	if err != nil {
		t.Fatal(err)
	}
	untouched := func(when string) {
		t.Helper()
		var n int
		err := db.Owner.QueryRow(ctx, "SELECT count(*) FROM runtime.outbox_events WHERE attempts=0 AND published_at IS NULL").Scan(&n)
		if err != nil || n != 1 {
			t.Fatalf("%s: %d events wait untouched, %v", when, n, err)
		}
	}

	// Without the address of the owner the schema is there and the stream is not.
	if err := migrate(ctx, log); err != nil {
		t.Fatal(err)
	}
	if stop, err := publish(ctx, "test", log); err == nil || !strings.Contains(err.Error(), "does not exist") {
		if err == nil {
			stop()
		}
		t.Fatalf("the relay started without a stream: %v", err)
	}
	untouched("after the refusal")

	// By mistake the address is that of another environment. Its stream stays as it is, and a repetition
	// with the right one goes on from there.
	other, elsewhere := natstest.New(t)
	if err := outbox.Setup(ctx, elsewhere, "dev"); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RUNTIME_OWNER_NATS_URL", other)
	if err := migrate(ctx, log); err == nil || !strings.Contains(err.Error(), "another environment") {
		t.Fatalf("migrate with the stream of another environment: %v", err)
	}
	if err := outbox.Check(ctx, elsewhere, "dev"); err != nil {
		t.Errorf("the other environment has lost its stream: %v", err)
	}
	untouched("after a migrate that failed")

	t.Setenv("RUNTIME_OWNER_NATS_URL", address)
	for range 2 { // Again changes nothing.
		if err := migrate(ctx, log); err != nil {
			t.Fatal(err)
		}
	}
	untouched("after migrate")
	stop, err := publish(ctx, "test", log)
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	for limit := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		var published int
		if err := db.Owner.QueryRow(ctx, "SELECT count(*) FROM runtime.outbox_events WHERE published_at IS NOT NULL").Scan(&published); err != nil {
			t.Fatal(err)
		}
		if published == 1 {
			break
		}
		if time.Now().After(limit) {
			t.Fatal("the event was not published")
		}
	}
	stream, err := js.Stream(ctx, outbox.Stream)
	if err != nil {
		t.Fatal(err)
	}
	if n := stream.CachedInfo().State.Msgs; n != 1 {
		t.Errorf("%d messages in the stream", n)
	}
}

// An address may hold a password, so no error repeats it.
func TestQueueKeepsPasswords(t *testing.T) {
	t.Setenv("RUNTIME_NATS_URL", "nats://relay:synthetic-secret@127.0.0.1:1")
	if _, _, err := queue("RUNTIME_NATS_URL"); err == nil || strings.Contains(err.Error(), "synthetic-secret") {
		t.Errorf("%v", err)
	}
}
