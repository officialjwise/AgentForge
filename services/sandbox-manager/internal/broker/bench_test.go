package broker

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/pgtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// desk is a policy service that knows the decisions a test made.
type desk struct {
	mu     sync.Mutex
	grants map[policy.Request]policy.Grant
}

func (d *desk) Verify(_ context.Context, r policy.Request) (policy.Grant, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	g, ok := d.grants[r]
	if !ok {
		return g, domain.Errorf(domain.DecisionRequired, "there is no such decision")
	}
	return g, nil
}

// cable is a connection to a backend that can break: then no call gets through and no event arrives,
// while the backend goes on.
type cable struct {
	backend.Adapter
	gone chan struct{}
	once sync.Once
	// loseStart breaks the connection after the next start was carried out and before its answer.
	loseStart atomic.Bool
}

func plug(a backend.Adapter) *cable { return &cable{Adapter: a, gone: make(chan struct{})} }

func (c *cable) cut() { c.once.Do(func() { close(c.gone) }) }

func (c *cable) broken() error {
	select {
	case <-c.gone:
		return away()
	default:
		return nil
	}
}

func (c *cable) started(s domain.AttemptStatus, err error) (domain.AttemptStatus, error) {
	if c.loseStart.CompareAndSwap(true, false) {
		c.cut()
		return domain.AttemptStatus{}, away()
	}
	return s, err
}

func (c *cable) StartRun(ctx context.Context, r domain.StartRequest) (domain.AttemptStatus, error) {
	if err := c.broken(); err != nil {
		return domain.AttemptStatus{}, err
	}
	return c.started(c.Adapter.StartRun(ctx, r))
}

func (c *cable) ResumeRun(ctx context.Context, r domain.StartRequest) (domain.AttemptStatus, error) {
	if err := c.broken(); err != nil {
		return domain.AttemptStatus{}, err
	}
	return c.started(c.Adapter.ResumeRun(ctx, r))
}

func (c *cable) CancelRun(ctx context.Context, r domain.CancelRequest) error {
	if err := c.broken(); err != nil {
		return err
	}
	return c.Adapter.CancelRun(ctx, r)
}

func (c *cable) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	if err := c.broken(); err != nil {
		return domain.AttemptStatus{}, err
	}
	return c.Adapter.Attempt(ctx, run, attempt)
}

func (c *cable) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	if err := c.broken(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	go func() {
		defer cancel()
		select {
		case <-c.gone:
		case <-ctx.Done():
		}
	}()
	return c.Adapter.Events(ctx, run, attempt, from)
}

func (c *cable) Artifact(ctx context.Context, tenant, sha256 string) ([]byte, error) {
	if err := c.broken(); err != nil {
		return nil, err
	}
	return c.Adapter.Artifact(ctx, tenant, sha256)
}

func (c *cable) Cleanup(ctx context.Context, run string) (domain.CleanupReport, error) {
	if err := c.broken(); err != nil {
		return domain.CleanupReport{}, err
	}
	return c.Adapter.Cleanup(ctx, run)
}

// bench is a broker with a database of its own.
type bench struct {
	*testing.T
	db     pgtest.Database
	desk   *desk
	config Config
	b      *Broker

	tenant, project, person string
}

func newBench(t *testing.T, change func(*Config)) *bench {
	t.Helper()
	b := &bench{
		T: t, db: pgtest.New(t), desk: &desk{grants: map[policy.Request]policy.Grant{}},
		tenant: domain.NewID(domain.Tenant), project: domain.NewID(domain.Project), person: domain.NewID(domain.User),
	}
	b.config = Config{Stage: "test", Policy: b.desk, Patience: 5 * time.Second, Reconcile: time.Minute, Health: 50 * time.Millisecond, Sweep: 50 * time.Millisecond}
	if change != nil {
		change(&b.config)
	}
	b.start()
	t.Cleanup(func() {
		b.b.Close()
		b.audit()
	})
	return b
}

// start starts a broker, as a new process would.
func (b *bench) start() {
	b.Helper()
	b.config.Store = store.New(b.db.Runtime, "test")
	var err error
	if b.b, err = Start(b.Context(), b.config); err != nil {
		b.Fatal(err)
	}
}

// attach connects a backend with the given name.
func (b *bench) attach(name string, a backend.Adapter) (string, *cable) {
	b.Helper()
	c := plug(a)
	w := auth.Worker{Tenant: b.tenant, Name: name, Kind: domain.Fake}
	var id string
	b.until("the backend is free", func() bool {
		var err error
		if id, err = b.b.Attach(b.Context(), w, c, c.gone); err != nil && !domain.Is(err, domain.Conflict) {
			b.Fatal(err)
		}
		return err == nil
	})
	b.Cleanup(c.cut)
	return id, c
}

func scripted(t testing.TB, dir string, report domain.CapabilityReport) *fake.Adapter {
	t.Helper()
	a, err := fake.New(dir, report)
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func (b *bench) until(what string, done func() bool) {
	b.Helper()
	for limit := time.Now().Add(40 * time.Second); !done(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(limit) {
			b.Fatalf("it takes too long until %s", what)
		}
	}
}

// decide makes a decision that allows exactly one thing.
func (b *bench) decide(a policy.Action, resource, hash string) string {
	return b.grant(a, resource, hash, policy.Grant{Tenant: b.tenant, Project: b.project, Principal: b.person, Mode: "agent", ID: "grant-1"})
}

func (b *bench) grant(a policy.Action, resource, hash string, g policy.Grant) string {
	b.desk.mu.Lock()
	defer b.desk.mu.Unlock()
	ref := domain.NewID(domain.Decision)
	b.desk.grants[policy.Request{Ref: ref, Tenant: b.tenant, Action: a, Resource: resource, Hash: hash}] = g
	return ref
}

func newKey() string { return domain.NewID(domain.Request) }

func (b *bench) workspaceRequest(backendID string, trust domain.Trust) WorkspaceRequest {
	b.Helper()
	r := WorkspaceRequest{
		Origin: Origin{Correlation: "req_test", Traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"},
		Key:    newKey(), Project: b.project, Backend: backendID, Trust: trust, IdleTTL: time.Hour,
	}
	hash, err := r.Hash()
	if err != nil {
		b.Fatal(err)
	}
	r.Decision = b.decide(policy.CreateWorkspace, b.project, hash)
	return r
}

func (b *bench) workspace(backendID string) string {
	b.Helper()
	w, err := b.b.CreateWorkspace(b.Context(), b.tenant, b.workspaceRequest(backendID, domain.Trusted))
	if err != nil {
		b.Fatal(err)
	}
	if w.State != statemachine.WorkspaceReady {
		b.Fatalf("the new workspace is %s", w.State)
	}
	return w.ID
}

func command(workspace string, argv ...string) domain.RunSpec {
	return domain.RunSpec{WorkspaceID: workspace, Trust: domain.Trusted, Command: domain.Command{Argv: argv}}
}

func inShell(workspace, script string) domain.RunSpec {
	return domain.RunSpec{
		WorkspaceID: workspace, Trust: domain.Trusted, Command: domain.Command{Mode: domain.ByShell, Shell: "/bin/sh", Script: script},
	}
}

// start starts a run whose decision allows a shell, if there is one, with the input that it is given.
func (b *bench) start(s domain.RunSpec, input []byte) string {
	b.Helper()
	s.Command.Input = domain.NewInput(input)
	q := b.request(s)
	q.Input = input
	if s.Command.Mode == domain.ByShell {
		b.allowShell(q.Decision)
	}
	r, err := b.b.CreateRun(b.Context(), b.tenant, q)
	if err != nil {
		b.Fatal(err)
	}
	return r.ID
}

func (b *bench) allowShell(decision string) {
	b.desk.mu.Lock()
	defer b.desk.mu.Unlock()
	for r, g := range b.desk.grants {
		if r.Ref == decision {
			g.Shell = true
			b.desk.grants[r] = g
		}
	}
}

// request asks for a run with a key and a decision of its own.
func (b *bench) request(s domain.RunSpec) RunRequest {
	b.Helper()
	normal, err := s.Normalize()
	if err != nil {
		b.Fatal(err)
	}
	hash, err := normal.Hash()
	if err != nil {
		b.Fatal(err)
	}
	return RunRequest{
		Origin: Origin{Correlation: "req_test", Traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"},
		Key:    newKey(), Decision: b.decide(policy.StartRun, s.WorkspaceID, hash), Spec: s,
	}
}

func (b *bench) run(workspace string, argv ...string) string {
	b.Helper()
	r, err := b.b.CreateRun(b.Context(), b.tenant, b.request(command(workspace, argv...)))
	if err != nil {
		b.Fatal(err)
	}
	return r.ID
}

func (b *bench) look(run string) store.Run {
	b.Helper()
	r, _, err := b.b.Run(b.Context(), b.tenant, run)
	if err != nil {
		b.Fatal(err)
	}
	return r
}

func (b *bench) reaches(run string, states ...statemachine.RunState) store.Run {
	b.Helper()
	var r store.Run
	b.until(fmt.Sprintf("the run is %v", states), func() bool {
		r = b.look(run)
		return slices.Contains(states, r.State)
	})
	return r
}

func (b *bench) closes(run string, want domain.Result) store.Run {
	b.Helper()
	r := b.reaches(run, statemachine.RunClosed)
	if r.Result != want {
		b.Fatalf("the run ended with %q (%s) instead of %q", r.Result, r.Reason, want)
	}
	return r
}

// states lists the states that a run went through, from its events.
func (b *bench) states(run string) (out []string) {
	b.Helper()
	err := b.b.Events(b.Context(), b.tenant, run, 0, false, func(_ store.Run, some []store.Event) error {
		for _, e := range some {
			if e.Type == events.RunStateChanged {
				var c events.StateChange
				if err := json.Unmarshal(e.Payload, &c); err != nil {
					return err
				}
				out = append(out, c.To)
			}
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
	return out
}

func refuses(t testing.TB, what string, err error, want domain.Code) {
	t.Helper()
	if domain.CodeOf(err) != want || err == nil {
		t.Errorf("%s: %v instead of %s", what, err, want)
	}
}

// audit checks the invariants of docs/architecture/runtime-state-machines.md section 5 for everything
// that is in the database, as its owner.
func (b *bench) audit() {
	b.Helper()
	ctx := context.Background()
	zero := func(what, query string) {
		b.Helper()
		var n int
		if err := b.db.Owner.QueryRow(ctx, query).Scan(&n); err != nil {
			b.Errorf("%s: %v", what, err)
		} else if n != 0 {
			b.Errorf("%s: %d times", what, n)
		}
	}
	zero("numbers of events with a gap (5)", `SELECT count(*) FROM (SELECT seq,row_number() OVER (PARTITION BY run_id ORDER BY seq) n
 FROM runtime.run_events) x WHERE seq<>n`)
	zero("runs whose last number is wrong (5)", `SELECT count(*) FROM runtime.runs r
 WHERE last_seq<>(SELECT max(seq) FROM runtime.run_events e WHERE e.run_id=r.id)`)
	zero("events that differ from the outbox", `SELECT count(*) FROM runtime.run_events e
 FULL JOIN (SELECT * FROM runtime.outbox_events WHERE event->'subject'->>'type'='run') o ON o.id=e.event_id
 WHERE o.id IS NULL OR e.event_id IS NULL OR o.event->'data'<>e.payload OR o.event->>'aggregate_sequence'<>e.seq::text
  OR o.event->>'event_type'<>e.type OR o.tenant_id<>e.tenant_id`)
	zero("workspace events with a gap", `SELECT count(*) FROM (SELECT (event->>'aggregate_sequence')::bigint seq,
  row_number() OVER (PARTITION BY event->'subject'->>'id' ORDER BY (event->>'aggregate_sequence')::bigint) n
  FROM runtime.outbox_events WHERE event->'subject'->>'type'='workspace') x WHERE seq<>n`)
	zero("open attempts that are not the newest (2, 3)", `SELECT count(*) FROM runtime.run_attempts a
 WHERE state IN ('created','dispatched','started','lost')
  AND attempt_no<(SELECT max(attempt_no) FROM runtime.run_attempts x WHERE x.run_id=a.run_id)`)
	zero("tokens that do not grow with the attempts (3)", "SELECT count(*) FROM runtime.run_attempts WHERE fencing_token<>attempt_no")
	zero("closed runs with an open attempt", `SELECT count(*) FROM runtime.runs r JOIN runtime.run_attempts a ON a.run_id=r.id
 WHERE r.state='closed' AND a.state NOT IN ('finished','not_started','unknown_outcome')`)
	zero("attempts that were dispatched twice (7)", `SELECT count(*) FROM (SELECT attempt_id FROM runtime.run_events
 WHERE type='run.state.changed' AND payload->>'to_state'='provisioning' GROUP BY attempt_id HAVING count(*)>1) x`)
	zero("processes that started twice (7)", `SELECT count(*) FROM (SELECT attempt_id FROM runtime.run_events
 WHERE type='run.process.started' GROUP BY attempt_id HAVING count(*)>1) x`)
	zero("untrusted runs without isolation (6)", `SELECT count(*) FROM runtime.runs r JOIN runtime.run_attempts a ON a.run_id=r.id
 JOIN runtime.backends b ON b.id=r.backend_id
 WHERE r.spec::jsonb->>'trust'='untrusted' AND a.journal_id IS NOT NULL AND b.isolation_level='trusted_local_none'`)

	rows, err := b.db.Owner.Query(ctx, `SELECT run_id::text,coalesce(payload->>'from_state',''),payload->>'to_state',attempt_id::text FROM runtime.run_events
 WHERE type='run.state.changed' ORDER BY run_id,seq`)
	if err != nil {
		b.Error(err)
		return
	}
	type step struct{ Run, From, To, Attempt string }
	steps, err := pgx.CollectRows(rows, pgx.RowToStructByPos[step])
	if err != nil {
		b.Error(err)
	}
	last := step{}
	for _, s := range steps {
		if s.Run != last.Run {
			last = step{}
		}
		if s.From != last.To {
			b.Errorf("run %s went on from %q after it was %q", s.Run, s.From, last.To)
		}
		legal := slices.ContainsFunc(statemachine.Run.Rules(), func(r statemachine.Rule[statemachine.RunState]) bool {
			return slices.Contains(r.From, statemachine.RunState(s.From)) && string(r.To) == s.To
		})
		if !legal {
			b.Errorf("run %s went from %q to %q (1)", s.Run, s.From, s.To)
		}
		if (s.From == "closed") != (last.Attempt != "" && s.Attempt != last.Attempt) {
			b.Errorf("run %s left %q with attempt %s after %s (4)", s.Run, s.From, s.Attempt, last.Attempt)
		}
		last = s
	}
}

// once checks that no attempt had more than one process.
func once(t testing.TB, a *fake.Adapter) {
	t.Helper()
	for attempt, n := range a.Starts() {
		if n != 1 {
			t.Errorf("attempt %s was started %d times", attempt, n)
		}
	}
}

func same(t testing.TB, what string, have []string, want string) {
	t.Helper()
	if got := strings.Join(have, " "); got != want {
		t.Errorf("%s:\n have %s\n want %s", what, got, want)
	}
}
