package outbox

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/natstest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/pgtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// fill makes a workspace and lets it go through n more events.
func fill(t *testing.T, db pgtest.Database, n int) {
	t.Helper()
	ctx := t.Context()
	s := store.New(db.Runtime, "test")
	var w store.Workspace
	err := s.In(ctx, domain.NewID(domain.Tenant), func(tx *store.Tx) error {
		b, err := tx.Register(ctx, "one", domain.Fake, "worker:one", domain.Registration{Build: "test", JournalID: "jnl", Capabilities: fake.Report(domain.TrustedLocalNone)})
		if err != nil {
			return err
		}
		w = store.Workspace{
			ID: domain.NewID(domain.Workspace), Project: domain.NewID(domain.Project), Backend: b.ID, Trust: domain.Trusted, IdleTTL: time.Minute,
			CreatedBy: "usr", Key: "sixteen characters", RequestHash: "sha256:" + strings.Repeat("ab", 32), Correlation: "req_1", Traceparent: "00-1",
		}
		if err := tx.AddWorkspace(ctx, &w); err != nil {
			return err
		}
		for range n {
			if err := tx.Touch(ctx, &w, &events.FileChange{Workspace: w.ID, Path: "a", Operation: "created", ChangedBy: "svc"}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func relay(db pgtest.Database, js jetstream.JetStream) *Relay {
	return &Relay{DB: db.Relay, JS: js, Env: "test", Log: slog.New(slog.DiscardHandler), Attempts: 3, Pause: 50 * time.Millisecond}
}

func waiting(t *testing.T, db pgtest.Database) (open, dead int) {
	t.Helper()
	err := db.Owner.QueryRow(t.Context(), `SELECT count(*) FILTER (WHERE published_at IS NULL AND dead_lettered_at IS NULL),
 count(*) FILTER (WHERE dead_lettered_at IS NOT NULL) FROM runtime.outbox_events`).Scan(&open, &dead)
	if err != nil {
		t.Fatal(err)
	}
	return open, dead
}

func TestRelay(t *testing.T) {
	db := pgtest.New(t)
	_, js := natstest.New(t)
	if err := Setup(t.Context(), js, "test"); err != nil {
		t.Fatal(err)
	}
	const more = 249
	fill(t, db, more)
	r := relay(db, js)
	// Two relays share the work.
	ctx, stop := context.WithCancel(t.Context())
	done := make(chan struct{}, 2)
	for range 2 {
		go func() { r.Run(ctx); done <- struct{}{} }()
	}
	for limit := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if open, _ := waiting(t, db); open == 0 {
			break
		}
		if time.Now().After(limit) {
			t.Fatal("events are left")
		}
	}
	stop()
	<-done
	<-done

	stream, err := js.Stream(t.Context(), Stream)
	if err != nil {
		t.Fatal(err)
	}
	info, err := stream.Info(t.Context())
	if err != nil || info.State.Msgs != more+1 {
		t.Fatalf("%d messages, %v", info.State.Msgs, err)
	}
	seen := map[string]bool{}
	for i := range info.State.Msgs {
		m, err := stream.GetMsg(t.Context(), i+1)
		if err != nil {
			t.Fatal(err)
		}
		var e events.Envelope
		if err := json.Unmarshal(m.Data, &e); err != nil {
			t.Fatal(err)
		}
		if seen[e.ID] || e.PublishedAt == "" || m.Subject != "af.test.runtime."+string(e.Type)+".v1" || m.Header.Get("Nats-Msg-Id") != e.ID {
			t.Errorf("%s: %+v", m.Subject, e)
		}
		seen[e.ID] = true
	}

	if c := r.Counts(); c != (Counts{Published: more + 1}) {
		t.Errorf("counted: %+v", c)
	}

	// A crash after the acknowledgement and before the mark: the event goes out again, and the stream
	// keeps one.
	if _, err := db.Owner.Exec(t.Context(), "UPDATE runtime.outbox_events SET published_at=NULL WHERE id IN (SELECT id FROM runtime.outbox_events LIMIT 10)"); err != nil {
		t.Fatal(err)
	}
	if n, err := r.Step(t.Context()); n != 10 || err != nil {
		t.Errorf("%d again, %v", n, err)
	}
	if info, err = stream.Info(t.Context()); err != nil || info.State.Msgs != more+1 {
		t.Errorf("%d messages after a repetition, %v", info.State.Msgs, err)
	}
}

// Without a stream nothing is lost: events wait, and after the last attempt they are set aside where
// somebody can see them.
func TestRelayWithoutStream(t *testing.T) {
	db := pgtest.New(t)
	_, js := natstest.New(t)
	fill(t, db, 1)
	r := relay(db, js)
	r.Pause = time.Minute
	// The test sets the times itself, so it does not matter how fast the machine is.
	due := func(in string) {
		t.Helper()
		if _, err := db.Owner.Exec(t.Context(), "UPDATE runtime.outbox_events SET available_at=now()+$1::text::interval", in); err != nil {
			t.Fatal(err)
		}
	}
	for attempt := 1; attempt <= r.Attempts; attempt++ {
		due("0")
		var before time.Time
		if err := db.Owner.QueryRow(t.Context(), "SELECT clock_timestamp()").Scan(&before); err != nil {
			t.Fatal(err)
		}
		if n, err := r.Step(t.Context()); n != 2 || err != nil {
			t.Fatalf("attempt %d: %d events, %v", attempt, n, err)
		}
		var paused int
		if err := db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.outbox_events WHERE available_at>=$1::timestamptz+interval '1 second'", before).Scan(&paused); err != nil || paused != 2 {
			t.Errorf("attempt %d: a pause for %d events, %v", attempt, paused, err)
		}
		due("1 hour")
		if n, err := r.Step(t.Context()); n != 0 || err != nil {
			t.Errorf("tried again during the pause: %d, %v", n, err)
		}
	}
	due("0")
	if n, err := r.Step(t.Context()); n != 0 || err != nil {
		t.Errorf("tried again after the last attempt: %d, %v", n, err)
	}
	if open, dead := waiting(t, db); open != 0 || dead != 2 {
		t.Errorf("%d wait and %d are set aside", open, dead)
	}
	var codes int
	if err := db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.outbox_events WHERE last_error_code='PUBLISH_FAILED' AND attempts=3").Scan(&codes); err != nil || codes != 2 {
		t.Errorf("%d with a code, %v", codes, err)
	}
	if c := r.Counts(); c != (Counts{Retried: 4, SetAside: 2}) {
		t.Errorf("counted: %+v", c)
	}
}

// An event that is not the one of its row goes nowhere, and does not hold up the others.
func TestRelayRefusesWrongEvent(t *testing.T) {
	db := pgtest.New(t)
	_, js := natstest.New(t)
	if err := Setup(t.Context(), js, "test"); err != nil {
		t.Fatal(err)
	}
	fill(t, db, 2)
	other, _ := json.Marshal(domain.NewID(domain.Tenant))
	if _, err := db.Owner.Exec(t.Context(), `UPDATE runtime.outbox_events SET event=jsonb_set(event,'{tenant_id}',$1)
 WHERE id=(SELECT id FROM runtime.outbox_events ORDER BY id LIMIT 1)`, other); err != nil {
		t.Fatal(err)
	}
	if n, err := relay(db, js).Step(t.Context()); n != 3 || err != nil {
		t.Fatalf("%d, %v", n, err)
	}
	var good, bad int
	err := db.Owner.QueryRow(t.Context(), `SELECT count(*) FILTER (WHERE published_at IS NOT NULL),count(*) FILTER (WHERE last_error_code='EVENT_INVALID')
 FROM runtime.outbox_events`).Scan(&good, &bad)
	if err != nil || good != 2 || bad != 1 {
		t.Errorf("%d published and %d refused, %v", good, bad, err)
	}
}

func TestSetupTwice(t *testing.T) {
	_, js := natstest.New(t)
	old := settings("test")
	old.MaxAge = time.Hour
	if _, err := js.CreateStream(t.Context(), old); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := Setup(t.Context(), js, "test"); err != nil {
			t.Fatal(err)
		}
	}
	stream, err := js.Stream(t.Context(), Stream)
	if err != nil {
		t.Fatal(err)
	}
	c := stream.CachedInfo().Config
	if c.MaxBytes != 256<<20 || c.MaxAge != 14*24*time.Hour || c.Discard != jetstream.DiscardNew || c.Subjects[0] != "af.test.runtime.>" {
		t.Errorf("%+v", c)
	}
}

// The stream of one environment is not taken away by another one on the same server.
func TestSetupOfAnotherEnvironment(t *testing.T) {
	_, js := natstest.New(t)
	if err := Setup(t.Context(), js, "dev"); err != nil {
		t.Fatal(err)
	}
	if err := Setup(t.Context(), js, "test"); err == nil || !strings.Contains(err.Error(), "another environment") {
		t.Errorf("a stream that is there for another environment: %v", err)
	}
	if err := Check(t.Context(), js, "dev"); err != nil {
		t.Errorf("the first environment has lost its stream: %v", err)
	}
}

// What the relay asks before it starts: a stream that is not there or takes other subjects is refused.
func TestCheck(t *testing.T) {
	_, js := natstest.New(t)
	if err := Check(t.Context(), js, "test"); err == nil || !strings.Contains(err.Error(), "does not exist") {
		t.Errorf("without a stream: %v", err)
	}
	if err := Setup(t.Context(), js, "dev"); err != nil {
		t.Fatal(err)
	}
	if err := Check(t.Context(), js, "test"); err == nil || !strings.Contains(err.Error(), "another environment") {
		t.Errorf("with the stream of another environment: %v", err)
	}
	if err := Check(t.Context(), js, "dev"); err != nil {
		t.Error(err)
	}
}
