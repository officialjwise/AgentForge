package broker

import (
	"context"
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

const why = "I looked at the process list of the machine"

// told is a worker that says about its attempts what a test wants. About a run that says does not name, the
// backend behind it answers.
type told struct {
	backend.Adapter
	boot string

	mu    sync.Mutex
	says  map[string]domain.Phase
	fails error
	// silent is a run about which it only gives an error.
	silent string
	// asked is called with each question about an attempt, before the answer is made.
	asked func(ctx context.Context, run string)
	// checked is called with each question about its health.
	checked func(ctx context.Context)
	stops   []domain.CancelRequest
	// removals counts the workspaces that it was told to remove.
	removals atomic.Int32
}

func tell(a backend.Adapter, boot string) *told {
	return &told{Adapter: a, boot: boot, says: map[string]domain.Phase{}}
}

func (w *told) say(run string, p domain.Phase, fails error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.says[run], w.fails = p, fails
}

func (w *told) about(run string) (p domain.Phase, known bool, err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	p, known = w.says[run]
	return p, known, w.fails
}

func (w *told) Register(ctx context.Context) (domain.Registration, error) {
	r, err := w.Adapter.Register(ctx)
	r.BootID = w.boot
	return r, err
}

func (w *told) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	if w.asked != nil {
		w.asked(ctx, run)
	}
	p, known, err := w.about(run)
	if run == w.silent {
		return domain.AttemptStatus{}, domain.Errorf(domain.Internal, "this cannot be said")
	}
	if !known {
		return w.Adapter.Attempt(ctx, run, attempt)
	}
	return domain.AttemptStatus{Run: run, Attempt: attempt, Phase: p}, err
}

// DestroyWorkspace removes nothing and says that it did. The backend behind it may still have a program there.
func (w *told) DestroyWorkspace(_ context.Context, id string) (domain.CleanupReport, error) {
	w.removals.Add(1)
	r := domain.NewCleanupReport("workspace", id)
	r.Removed = append(r.Removed, domain.CleanupItem{Kind: "file_tree", Ref: id})
	return r, nil
}

func (w *told) Health(ctx context.Context) (domain.Health, error) {
	if w.checked != nil {
		w.checked(ctx)
	}
	return w.Adapter.Health(ctx)
}

func (w *told) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	if _, known, _ := w.about(run); known {
		return nil, domain.Errorf(domain.NotFound, "there are no reports")
	}
	return w.Adapter.Events(ctx, run, attempt, from)
}

// Cleanup finds nothing out about a process, so a run whose outcome is unknown stays open.
func (w *told) Cleanup(ctx context.Context, run string) (domain.CleanupReport, error) {
	if _, known, _ := w.about(run); known {
		r := domain.NewCleanupReport("run", run)
		r.Retained = append(r.Retained, domain.CleanupItem{Kind: "process", Ref: "the process", Reason: mayStillRun})
		return r, nil
	}
	return w.Adapter.Cleanup(ctx, run)
}

func (w *told) CancelRun(ctx context.Context, r domain.CancelRequest) error {
	w.mu.Lock()
	w.stops = append(w.stops, r)
	w.mu.Unlock()
	return w.Adapter.CancelRun(ctx, r)
}

// statement is a request to settle a run by what is known now, with the grant of a person who asked for it.
// Change can alter both before the decision is made.
func (b *bench) statement(run string, s domain.Statement, change func(*SettleRequest, *policy.Grant)) SettleRequest {
	b.Helper()
	r := b.look(run)
	q := SettleRequest{Run: run, Attempt: r.Last.ID, Statement: s, Reason: why, SeenSeq: uint64(r.LastSeq), Service: "svc_test"}
	if report, err := b.report(run); err == nil {
		q.SeenReport = report.ID
	} else if !domain.Is(err, domain.NotFound) {
		b.Fatal(err)
	}
	g := policy.Grant{Tenant: b.tenant, Project: b.project, Principal: b.person, Mode: "plan", ID: "grant-1", AskedByPerson: true}
	if change != nil {
		change(&q, &g)
	}
	hash, err := q.Hash()
	if err != nil {
		b.Fatal(err)
	}
	q.Decision = b.grant(policy.SettleRun, q.Run, hash, g)
	return q
}

func (b *bench) report(run string) (r domain.CleanupReport, err error) {
	err = b.b.Store.In(b.Context(), b.tenant, func(tx *store.Tx) (err error) {
		r, err = tx.LastCleanup(b.Context(), domain.Run, run)
		return err
	})
	return r, err
}

func (b *bench) settlement(attempt string) (s store.Settlement, err error) {
	err = b.b.Store.In(b.Context(), b.tenant, func(tx *store.Tx) (err error) {
		s, err = tx.Settlement(b.Context(), attempt)
		return err
	})
	return s, err
}

func (b *bench) settle(q SettleRequest) store.Run {
	b.Helper()
	r, err := b.b.SettleRun(b.Context(), b.tenant, q)
	if err != nil {
		b.Fatal(err)
	}
	return r
}

// kinds lists the types of the events of a run, and checks that the reason of a person is in none.
func (b *bench) kinds(run string) (out []string) {
	b.Helper()
	err := b.b.Events(b.Context(), b.tenant, run, 0, false, func(_ store.Run, some []store.Event) error {
		for _, e := range some {
			out = append(out, string(e.Type))
			if strings.Contains(string(e.Payload), why) {
				b.Errorf("the event %s has the reason in it", e.Type)
			}
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
	return out
}

func times(all []string, one events.Type) (n int) {
	for _, s := range all {
		if s == string(one) {
			n++
		}
	}
	return n
}

// open is a run whose program goes on and whose outcome is unknown, since the worker that is connected
// cannot say anything about it.
func (b *bench) open(w string, c *cable, back backend.Adapter) (run string, now *cable) {
	b.Helper()
	run = b.run(w, fake.Waits)
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	if t, ok := back.(*told); ok {
		t.say(run, domain.PhaseIndeterminate, nil)
	}
	_, now = b.attach("one", back)
	b.reaches(run, statemachine.RunUnknownOutcome)
	b.leaves(run, mayStillRun)
	return run, now
}

// isUnknown checks that a settled run is closed and does not look as if anybody knew how it ended.
func (b *bench) isUnknown(run string) {
	b.Helper()
	r := b.look(run)
	if r.State != statemachine.RunClosed || r.Result != "" || r.Reason != domain.OutcomeUnknown ||
		r.Last.State != statemachine.AttemptUnknownOutcome || r.Last.Recovered {
		b.Errorf("the settled run is %s, %q, %q, its attempt %s, recovered %v", r.State, r.Result, r.Reason, r.Last.State, r.Last.Recovered)
	}
}

// A person closes a run that nobody can determine. Its outcome stays unknown, and its workspace is free
// afterwards and not before.
func TestSettle(t *testing.T) {
	for name, c := range map[string]struct {
		worker    domain.WorkerThen
		boot      string
		statement domain.Statement
	}{
		"no worker, and the process has ended":        {domain.WorkerAway, "", domain.ProcessEnded},
		"no worker, and the machine was restarted":    {domain.WorkerAway, "", domain.MachineRestarted},
		"no worker, and the machine is gone":          {domain.WorkerAway, "", domain.MachineGone},
		"the same records and the same start":         {domain.SameRecords, "fake", domain.ProcessEnded},
		"the same records after a restart":            {domain.SameRecords, "later", domain.MachineRestarted},
		"other records and the same start":            {domain.OtherRecords, "fake", domain.ProcessEnded},
		"other records after a restart":               {domain.OtherRecords, "later", domain.MachineRestarted},
		"other records on another machine":            {domain.OtherRecords, "later", domain.MachineGone},
		"other records, and nobody knows the machine": {domain.OtherRecords, "", domain.ProcessEnded},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, cable, w := simple(t, func(o *Config) {
				if c.worker == domain.WorkerAway {
					o.Reconcile = 100 * time.Millisecond
				}
			})
			var run string
			switch c.worker {
			case domain.WorkerAway:
				run = b.run(w, fake.Waits)
				b.reaches(run, statemachine.RunRunning)
				cable.cut()
				b.reaches(run, statemachine.RunUnknownOutcome)
			case domain.SameRecords:
				run, _ = b.open(w, cable, tell(a, c.boot))
			case domain.OtherRecords:
				run, _ = b.open(w, cable, tell(scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)), c.boot))
			}
			_, err := b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "true")))
			refuses(t, "a run beside it, before", err, domain.WorkspaceNotReady)
			b.spaceIs(w, statemachine.WorkspaceInUse)

			q := b.statement(run, c.statement, nil)
			b.settle(q)
			b.isUnknown(run)
			b.spaceIs(w, statemachine.WorkspaceIdle)
			if _, err := b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "true"))); err != nil {
				t.Errorf("a run after it: %v", err)
			}
			same(t, "states", b.states(run), "accepted provisioning ready running lost reconciling unknown_outcome closed")
			kinds := b.kinds(run)
			if n := len(kinds); kinds[n-2] != string(events.RunSettled) || kinds[n-1] != string(events.RunStateChanged) || times(kinds, events.RunSettled) != 1 {
				t.Errorf("the events are %v", kinds)
			}
			s, err := b.settlement(q.Attempt)
			if err != nil {
				t.Fatal(err)
			}
			boot := c.boot
			if s.Decision != q.Decision || s.Principal != b.person || s.Mode != "plan" || s.Service != "svc_test" || s.Statement != c.statement ||
				s.Reason != why || s.SeenSeq != q.SeenSeq || s.SeenReport != q.SeenReport || s.Worker != c.worker || s.WorkerBoot != boot || s.Contradicted != nil {
				t.Errorf("stored is %+v", s)
			}

			// The same request again is the same settlement.
			before := b.look(run)
			b.settle(q)
			if after := b.look(run); after.LastSeq != before.LastSeq || after.Version != before.Version {
				t.Error("the same request again changed the run")
			}
			_, err = b.b.SettleRun(t.Context(), b.tenant, b.statement(run, domain.ProcessEnded, nil))
			refuses(t, "another settlement", err, domain.InvalidTransition)
		})
	}
}

// refusals returns a check that a request is refused and changes nothing about an open run.
func (b *bench) refusals(run string) func(name string, q SettleRequest, want domain.Code) {
	before := b.look(run)
	said := map[string]string{}
	return func(name string, q SettleRequest, want domain.Code) {
		b.Helper()
		r, err := b.b.SettleRun(b.Context(), b.tenant, q)
		refuses(b, name, err, want)
		if err == nil {
			b.Fatal("it was settled")
		}
		if r.ID != "" {
			b.Errorf("%s: the answer has a run in it", name)
		}
		if _, err := b.settlement(before.Last.ID); !domain.Is(err, domain.NotFound) {
			b.Errorf("%s: a settlement is stored, %v", name, err)
		}
		if r := b.look(run); r.State != statemachine.RunUnknownOutcome || r.LastSeq != before.LastSeq {
			b.Errorf("%s: the run is %s with %d events", name, r.State, r.LastSeq)
		}
		if want == domain.PolicyDenied {
			if other := said[err.Error()]; other != "" {
				b.Errorf("%s and %s are told the same", name, other)
			}
			said[err.Error()] = name
		}
	}
}

// Nothing is settled while the worker can still say more, or says nothing. The broker asks it by itself too, and
// may store a report about any of these answers at any time. So this test does not settle the run in the end.
func TestSettleAsksTheWorker(t *testing.T) {
	b, a, c, w := simple(t, nil)
	worker := tell(a, "fake")
	run, _ := b.open(w, c, worker)
	refused := b.refusals(run)
	for phase, want := range map[domain.Phase]domain.Code{
		domain.PhasePrepared: domain.OutcomeUnknown, domain.PhaseRunning: domain.OutcomeUnknown,
		domain.PhaseFinished: domain.InvalidTransition, domain.PhaseNotStarted: domain.InvalidTransition,
		"": domain.BackendUnavailable, "a phase of a newer worker": domain.BackendUnavailable,
	} {
		worker.say(run, phase, nil)
		refused("the worker says "+string(phase), b.statement(run, domain.ProcessEnded, nil), want)
	}
	worker.say(run, domain.PhaseIndeterminate, context.DeadlineExceeded)
	refused("the worker gives no answer", b.statement(run, domain.ProcessEnded, nil), domain.BackendUnavailable)
}

// A decision counts only for what was known when it was made. If the broker has stored a new report since, the
// person has to decide again.
func TestSettleAfterNews(t *testing.T) {
	b, a, c, w := simple(t, nil)
	worker := tell(a, "fake")
	run, _ := b.open(w, c, worker)
	stored := func(phase domain.Phase, reason string) {
		t.Helper()
		worker.say(run, phase, nil)
		b.b.drive(b.tenant, run)
		b.leaves(run, reason)
	}
	stored(domain.PhaseRunning, stillRuns)
	old := b.statement(run, domain.ProcessEnded, nil)
	stored(domain.PhaseIndeterminate, mayStillRun)
	b.refusals(run)("a decision from before the news", old, domain.PreconditionFailed)
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	b.isUnknown(run)
}

// Nothing is settled if the statement cannot be true, or if it was not a person who asked for exactly this. The
// worker says the same all the time, so the broker stores no new report meanwhile.
func TestSettleRefuses(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run, _ := b.open(w, c, tell(a, "fake"))
	refused := b.refusals(run)
	refused("the machine was not restarted", b.statement(run, domain.MachineRestarted, nil), domain.PreconditionFailed)
	refused("the machine is there", b.statement(run, domain.MachineGone, nil), domain.PreconditionFailed)
	refused("no statement", b.statement(run, "", nil), domain.Invalid)
	past := time.Now().Add(-time.Second)
	for name, x := range map[string]struct {
		change func(*SettleRequest, *policy.Grant)
		want   domain.Code
	}{
		"no reason":                   {func(q *SettleRequest, _ *policy.Grant) { q.Reason = "" }, domain.Invalid},
		"an event was missed":         {func(q *SettleRequest, _ *policy.Grant) { q.SeenSeq-- }, domain.PreconditionFailed},
		"no report was seen":          {func(q *SettleRequest, _ *policy.Grant) { q.SeenReport = "" }, domain.PreconditionFailed},
		"another report was seen":     {func(q *SettleRequest, _ *policy.Grant) { q.SeenReport = domain.NewID(domain.Cleanup) }, domain.PreconditionFailed},
		"another attempt":             {func(q *SettleRequest, _ *policy.Grant) { q.Attempt = domain.NewID(domain.Attempt) }, domain.PreconditionFailed},
		"another project":             {func(_ *SettleRequest, g *policy.Grant) { g.Project = domain.NewID(domain.Project) }, domain.DecisionRequired},
		"a service":                   {func(_ *SettleRequest, g *policy.Grant) { g.Principal = "svc_" + strings.TrimPrefix(b.person, "usr_") }, domain.PolicyDenied},
		"an agent":                    {func(_ *SettleRequest, g *policy.Grant) { g.Mode, g.AskedByPerson = "agent", false }, domain.PolicyDenied},
		"an agent with the mark":      {func(_ *SettleRequest, g *policy.Grant) { g.Mode = "agent" }, domain.PolicyDenied},
		"a mode without a person":     {func(_ *SettleRequest, g *policy.Grant) { g.Mode = "security" }, domain.PolicyDenied},
		"after the decision expired":  {func(_ *SettleRequest, g *policy.Grant) { g.Until = &past }, domain.DecisionRequired},
		"a person who asked for else": {func(_ *SettleRequest, g *policy.Grant) { g.AskedByPerson = false }, domain.PolicyDenied},
	} {
		refused(name, b.statement(run, domain.ProcessEnded, x.change), x.want)
	}
	good := b.statement(run, domain.ProcessEnded, nil)
	for name, change := range map[string]func(*SettleRequest){
		"no decision":       func(q *SettleRequest) { q.Decision = domain.NewID(domain.Decision) },
		"another reason":    func(q *SettleRequest) { q.Reason += "." },
		"another statement": func(q *SettleRequest) { q.Statement = domain.MachineGone },
	} {
		q := good
		change(&q)
		refused(name, q, domain.DecisionRequired)
	}
	b.blocked(w, run)

	// A run that goes on has nothing to settle.
	other := b.run(b.workspace(b.backendID()), fake.Waits)
	b.reaches(other, statemachine.RunRunning)
	_, err := b.b.SettleRun(t.Context(), b.tenant, b.statement(other, domain.ProcessEnded, nil))
	refuses(t, "a run that goes on", err, domain.InvalidTransition)

	b.settle(good) // None of that used the decision up.
	b.isUnknown(run)
}

// Two people settle the same run at the same moment. One of them does, and the other one is told.
func TestSettleTwice(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run, _ := b.open(w, c, tell(a, "fake"))
	first, second := b.statement(run, domain.ProcessEnded, nil), b.statement(run, domain.ProcessEnded, func(q *SettleRequest, g *policy.Grant) {
		q.Reason, g.Principal = "another person looked as well", domain.NewID(domain.User)
	})
	// Both have passed every check but the last ones when the first of them closes the run: they wait for
	// the row, which this transaction holds.
	var errs [2]error
	var both sync.WaitGroup
	err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
		if _, err := tx.Run(t.Context(), run, true); err != nil {
			return err
		}
		for i, q := range []SettleRequest{first, second} {
			both.Go(func() { _, errs[i] = b.b.SettleRun(t.Context(), b.tenant, q) })
		}
		b.until("both wait", func() bool {
			var n int
			if err := b.db.Owner.QueryRow(t.Context(), `SELECT count(*) FROM pg_stat_activity
 WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM runtime.runs%'`).Scan(&n); err != nil {
				t.Fatal(err)
			}
			return n >= 2
		})
		return nil
	})
	both.Wait()
	if err != nil {
		t.Fatal(err)
	}
	won, lost := first, errs[1]
	if errs[0] != nil {
		won, lost = second, errs[0]
	}
	if errs[0] != nil && errs[1] != nil {
		t.Fatalf("nobody settled it: %v, %v", errs[0], errs[1])
	}
	refuses(t, "the second one", lost, domain.InvalidTransition)
	if s, err := b.settlement(first.Attempt); err != nil || s.Decision != won.Decision || s.Reason != won.Reason {
		t.Errorf("stored is %+v, %v", s, err)
	}
	if n := times(b.kinds(run), events.RunSettled); n != 1 {
		t.Errorf("it was settled %d times", n)
	}
	b.isUnknown(run)
}

type mine struct{}

// The worker that has the process comes back after another one was asked and before the run is closed. It is
// asked as well, so nothing is settled.
func TestSettleWhileWorkerReturns(t *testing.T) {
	// The engine asks the worker as well, and stores a new report. Either of the two can be first.
	for name, c := range map[string]struct {
		engineFirst bool
		code        domain.Code
	}{
		"the settlement asks first": {false, domain.OutcomeUnknown},
		"the engine asks first":     {true, domain.PreconditionFailed},
	} {
		t.Run(name, func(t *testing.T) { settleWhileWorkerReturns(t, c.engineFirst, c.code) })
	}
}

func settleWhileWorkerReturns(t *testing.T, engineFirst bool, code domain.Code) {
	b, a, c, w := simple(t, nil)
	worker, back := tell(a, "fake"), tell(a, "fake")
	var now *cable
	var run string
	var q SettleRequest
	settled := make(chan struct{})
	back.asked = func(ctx context.Context, _ string) {
		if ctx.Value(mine{}) == nil && !engineFirst {
			select { // The engine waits until the settlement has its answer.
			case <-settled:
			case <-ctx.Done():
			}
		}
	}
	once := sync.Once{}
	worker.asked = func(ctx context.Context, _ string) {
		if ctx.Value(mine{}) == nil {
			return // The engine asks too.
		}
		once.Do(func() {
			now.cut()
			back.say(run, domain.PhaseRunning, nil)
			b.attach("one", back)
			if engineFirst {
				b.until("the engine has stored what it heard", func() bool {
					report, err := b.report(run)
					return err == nil && report.ID != q.SeenReport
				})
			}
		})
	}
	run, now = b.open(w, c, worker)
	q = b.statement(run, domain.ProcessEnded, nil)
	_, err := b.b.SettleRun(context.WithValue(t.Context(), mine{}, true), b.tenant, q)
	close(settled)
	refuses(t, "a settlement although the process is there", err, code)
	if _, err := b.settlement(q.Attempt); !domain.Is(err, domain.NotFound) {
		t.Errorf("it was settled: %v", err)
	}
	if r := b.look(run); r.State != statemachine.RunUnknownOutcome {
		t.Errorf("the run is %s", r.State)
	}
}

// The person was wrong: the process is still there when the worker returns. It is ended, its workspace is put
// on hold, and an event says so. What was stated stays as it is.
func TestContradictedSettlement(t *testing.T) {
	b, a, c, w := simple(t, func(o *Config) { o.Reconcile = 100 * time.Millisecond })
	run := b.run(w, fake.Stubborn)
	last := b.reaches(run, statemachine.RunRunning).Last
	c.cut()
	b.reaches(run, statemachine.RunUnknownOutcome)
	b.settle(b.statement(run, domain.MachineGone, nil))
	b.spaceIs(w, statemachine.WorkspaceIdle)

	worker := tell(a, "fake")
	b.attach("one", worker)
	b.until("the worker contradicts it", func() bool {
		s, err := b.settlement(last.ID)
		if err != nil {
			t.Fatal(err)
		}
		return s.Contradicted != nil
	})
	b.spaceIs(w, statemachine.WorkspaceQuarantined)
	b.until("the process has ended", func() bool {
		s, err := a.Attempt(t.Context(), run, last.ID)
		return err == nil && s.Phase == domain.PhaseFinished
	})
	worker.mu.Lock()
	for _, s := range worker.stops {
		if s.Run != run || s.Attempt != last.ID || s.Token != last.Token || s.Mode != domain.Terminate {
			t.Errorf("the stop is %+v", s)
		}
	}
	worker.mu.Unlock()
	b.isUnknown(run)
	kinds := b.kinds(run)
	if times(kinds, events.SettlementContradicted) != 1 || times(kinds, events.ProcessExited) != 0 {
		t.Errorf("the events are %v", kinds)
	}
	_, err := b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "true")))
	refuses(t, "a run in the held workspace", err, domain.WorkspaceNotReady)

	// What the run left is removed after the hold, and only then.
	reviewed := func() bool {
		var n int
		if err := b.db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.settlement_findings WHERE finding='ended'").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n == 1
	}
	if reviewed() {
		t.Error("something was removed during the hold")
	}
	if err := b.hold(w, false); err != nil {
		t.Fatal(err)
	}
	b.until("the worker has cleaned up", reviewed)
	b.closes(b.run(w, "true"), domain.Succeeded)
	b.isUnknown(run)
	once(t, a)
}

// The true result and a settlement meet in either order. Whatever comes first stays.
func TestResultAndSettlement(t *testing.T) {
	for name, settled := range map[string]bool{"the settlement first": true, "the result first": false} {
		t.Run(name, func(t *testing.T) {
			b, a, c, w := simple(t, nil)
			run, c := b.open(w, c, tell(a, "fake"))
			q := b.statement(run, domain.ProcessEnded, nil)
			if settled {
				b.settle(q)
			}
			c.cut()
			a.Finish(q.Attempt)
			b.attach("one", a) // In time, and it can prove how the program ended.
			if !settled {
				b.closes(run, domain.Succeeded)
				_, err := b.b.SettleRun(t.Context(), b.tenant, q)
				refuses(t, "a settlement after the result", err, domain.InvalidTransition)
				if _, err := b.settlement(q.Attempt); !domain.Is(err, domain.NotFound) {
					t.Errorf("it was settled: %v", err)
				}
				return
			}
			b.until("the worker was asked", func() bool {
				var left []store.Settlement
				err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) (err error) {
					left, err = tx.ToReview(t.Context(), b.backendID(), b.look(run).Last.Journal)
					return err
				})
				if err != nil {
					t.Fatal(err)
				}
				return len(left) == 0
			})
			b.isUnknown(run)
			if kinds := b.kinds(run); times(kinds, events.ProcessExited) != 0 || times(kinds, events.SettlementContradicted) != 0 {
				t.Errorf("the events are %v", kinds)
			}
			b.closes(b.run(w, "true"), domain.Succeeded)
		})
	}
}

// A report that was read before the settlement was stored and arrives after it changes nothing.
func TestReportAfterSettlement(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run, _ := b.open(w, c, tell(a, "fake"))
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	was, kinds := b.look(run), b.kinds(run)

	for _, e := range []domain.AttemptEvent{
		{Kind: domain.ProcessStarted, Process: "late", PID: 1},
		{Kind: domain.OutputRecorded, Process: "late", Stream: "stdout", Length: 1},
		{Kind: domain.Stopping},
		{Kind: domain.ProcessExited, Process: "late", Exit: &domain.Exit{}},
		{Kind: domain.NotStarted, ReasonCode: domain.Internal},
	} {
		e.Source, e.OccurredAt = was.Last.Source+1, time.Now()
		err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
			r, err := tx.Run(t.Context(), run, true)
			if err != nil {
				return err
			}
			return apply(t.Context(), tx, &r, was.Last.ID, e, true)
		})
		if err != nil {
			t.Errorf("%s: %v", e.Kind, err)
		}
		if now := b.look(run); !reflect.DeepEqual(now, was) {
			t.Errorf("%s changed the run from\n%+v to\n%+v", e.Kind, was, now)
		}
		if now := b.kinds(run); !slices.Equal(now, kinds) {
			t.Errorf("%s: the events were %v and are %v", e.Kind, kinds, now)
		}
	}
}

// Between the question to the worker and its reports a person can settle the run and resume it. The reports are
// about the old attempt, and nothing of them gets into the new one.
func TestReportsOfAnAttemptBefore(t *testing.T) {
	b, a, c, w := simple(t, func(o *Config) { o.Reconcile, o.Patience = 100*time.Millisecond, time.Hour })
	c.loseStart.Store(true) // So no report of the first attempt is stored, and its first one is number 1.
	run := b.run(w, fake.Waits)
	stale := b.reaches(run, statemachine.RunUnknownOutcome)
	if stale.Last.Source != 0 {
		t.Fatalf("%d reports are stored already", stale.Last.Source)
	}
	a.Finish(stale.Last.ID)
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	if _, err := b.resume(run, stale.Last.ID); err != nil {
		t.Fatal(err)
	}
	was, kinds := b.look(run), b.kinds(run)
	if was.State != statemachine.RunAccepted || was.Last.ID == stale.Last.ID {
		t.Fatalf("the run is %s", was.State)
	}

	// What a driver does that has read the run before all this, and has asked the worker already.
	d := &driver{b: b.b, tenant: b.tenant, run: run}
	conn := &connection{backend: stale.Backend, tenant: b.tenant, journal: stale.Last.Journal, adapter: a, gone: make(chan struct{}), since: time.Now()}
	for _, x := range []struct {
		what string
		do   func() error
	}{ // The cleanup is the last one, since the worker forgets the reports with it.
		{"reading the reports", func() error {
			_, err := d.replay(conn, stale)
			return err
		}},
		{"hearing the worker", func() error {
			now, _, err := d.hear(conn, stale)
			if now.Last.ID != was.Last.ID {
				t.Errorf("it goes on with attempt %s", now.Last.ID)
			}
			return err
		}},
		{"the cleanup", func() error {
			_, err := d.remove(conn, stale)
			return err
		}},
	} {
		if err := x.do(); err != nil {
			t.Errorf("%s: %v", x.what, err)
		}
		if now := b.look(run); !reflect.DeepEqual(now, was) {
			t.Errorf("%s changed the run from\n%+v to\n%+v", x.what, was, now)
		}
		if now := b.kinds(run); !slices.Equal(now, kinds) {
			t.Errorf("%s: the events were %v and are %v", x.what, kinds, now)
		}
	}
}

// A person settles a run while its worker is away, and another run waits in the same workspace. When the worker
// is back, that one starts only after the worker was asked about the settled one, and never beside its process.
func TestNothingStartsBeforeTheReview(t *testing.T) {
	for name, c := range map[string]struct {
		answer domain.Phase
		starts bool
	}{
		"the process is still there": {domain.PhaseRunning, false},
		"the worker cannot know":     {domain.PhaseIndeterminate, true},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, cable, w := simple(t, func(o *Config) { o.Reconcile, o.Patience = 100*time.Millisecond, time.Hour })
			run := b.run(w, fake.Waits)
			b.reaches(run, statemachine.RunRunning)
			cable.cut()
			b.reaches(run, statemachine.RunUnknownOutcome)
			b.settle(b.statement(run, domain.MachineGone, nil))
			next := b.run(w, "true")
			attempt := b.look(next).Last.ID

			back := tell(a, "fake")
			back.say(run, c.answer, nil)
			asked, goOn := make(chan struct{}), make(chan struct{})
			var first sync.Once
			back.asked = func(_ context.Context, about string) {
				if about == run {
					first.Do(func() {
						close(asked)
						<-goOn
					})
				}
			}
			// A run that wants to start looks at the health of its backend first. Whoever watches the backend
			// does that too, but with a time limit.
			var looks atomic.Int32
			back.checked = func(ctx context.Context) {
				if _, limited := ctx.Deadline(); !limited {
					looks.Add(1)
				}
			}
			b.attach("one", back)
			<-asked
			// At its second look the first one is over, and it has not led to a start.
			b.until("the next run has looked twice or started", func() bool { return looks.Load() > 1 || a.Starts()[attempt] > 0 })
			if a.Starts()[attempt] > 0 {
				t.Error("it started before the worker was asked about the settled run")
			}
			err := b.b.files(t.Context(), b.tenant, w, auth.Caller{}, func(context.Context, backend.Files) (*events.FileChange, error) {
				t.Error("the files were used")
				return nil, nil
			})
			refuses(t, "the files before the answer", err, domain.WorkspaceNotReady)
			close(goOn)
			if c.starts {
				b.closes(next, domain.Succeeded)
				return
			}
			if r := b.closes(next, ""); r.Reason != domain.WorkspaceNotReady {
				t.Errorf("the next run ended with %s", r.Reason)
			}
			if a.Starts()[attempt] > 0 {
				t.Error("it started beside the process")
			}
			b.spaceIs(w, statemachine.WorkspaceQuarantined)
		})
	}
}

// A removal waits for the answer too: what a run left that was settled wrongly has to stay for whoever looks
// into it.
func TestRemovalWaitsForTheReview(t *testing.T) {
	for name, c := range map[string]struct {
		answer domain.Phase
		gone   bool
	}{
		"the process is still there": {domain.PhaseRunning, false},
		"the worker cannot know":     {domain.PhaseIndeterminate, true},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, cable, w := simple(t, func(o *Config) { o.Reconcile = 100 * time.Millisecond })
			run := b.run(w, fake.Waits)
			b.reaches(run, statemachine.RunRunning)
			cable.cut()
			b.reaches(run, statemachine.RunUnknownOutcome)
			b.settle(b.statement(run, domain.MachineGone, nil))

			back := tell(a, "fake")
			back.say(run, c.answer, nil)
			asked, goOn := make(chan struct{}), make(chan struct{})
			var first sync.Once
			back.asked = func(ctx context.Context, _ string) {
				first.Do(func() {
					close(asked)
					select {
					case <-goOn:
					case <-ctx.Done():
					}
				})
			}
			b.attach("one", back)
			<-asked
			_, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
			refuses(t, "a removal before the answer", err, domain.WorkspaceNotReady)
			b.b.sweep(b.tenant)
			b.spaceIs(w, statemachine.WorkspaceTerminating)
			if back.removals.Load() > 0 {
				t.Error("the files were removed before the worker was asked about the settled run")
			}
			close(goOn)
			want := statemachine.WorkspaceQuarantined
			if c.gone {
				want = statemachine.WorkspaceTerminated
			}
			b.until("the workspace is "+string(want), func() bool {
				b.b.sweep(b.tenant)
				space, _, err := b.b.Workspace(t.Context(), b.tenant, w)
				if err != nil {
					t.Fatal(err)
				}
				return space.State == want
			})
			b.b.sweep(b.tenant)
			if n := back.removals.Load(); (n == 1) != c.gone || n > 1 {
				t.Errorf("the worker was told %d times to remove the files", n)
			}
		})
	}
}

// Whoever made a settlement may be gone before the worker is asked about it. Whoever finds that the workspace
// is not free yet asks then, so it does not stay closed.
func TestWhoeverWaitsAsks(t *testing.T) {
	for name, use := range map[string]func(b *bench, w string) bool{
		"a run": func(b *bench, w string) bool {
			b.closes(b.run(w, "true"), domain.Succeeded)
			return true
		},
		"the files": func(b *bench, w string) bool {
			err := b.b.files(b.Context(), b.tenant, w, auth.Caller{}, func(context.Context, backend.Files) (*events.FileChange, error) { return nil, nil })
			if err != nil {
				refuses(b, "the files before the answer", err, domain.WorkspaceNotReady)
			}
			return err == nil
		},
		"a removal": func(b *bench, w string) bool {
			_, err := b.b.DestroyWorkspace(b.Context(), b.tenant, w, 0)
			if err != nil {
				refuses(b, "a removal before the answer", err, domain.WorkspaceNotReady)
			}
			return err == nil
		},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, c, w := simple(t, nil)
			run, _ := b.open(w, c, tell(a, "fake"))
			b.until("no review is under way", func() bool {
				b.b.mu.Lock()
				defer b.b.mu.Unlock()
				return len(b.b.reviews) == 0
			})
			q := b.statement(run, domain.ProcessEnded, nil)
			// Only stored, as if the broker had got no answer to its commit.
			err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
				r, err := tx.Run(t.Context(), run, true)
				if err != nil {
					return err
				}
				if err := tx.Settle(t.Context(), &r, store.Settlement{
					Decision: q.Decision, Principal: b.person, Mode: "plan", Service: q.Service, Statement: q.Statement, Reason: q.Reason,
					SeenSeq: q.SeenSeq, SeenReport: q.SeenReport, Worker: domain.SameRecords, WorkerBoot: "fake",
				}); err != nil {
					return err
				}
				space, err := tx.Workspace(t.Context(), w)
				if err != nil {
					return err
				}
				return tx.MoveWorkspace(t.Context(), &space, "W6", "")
			})
			if err != nil {
				t.Fatal(err)
			}
			b.until("the workspace is free", func() bool { return use(b, w) })
		})
	}
}

// The hold after a contradiction can be released while the process is still there. Then the worker goes on being
// asked, and nothing starts before it says something else.
func TestReleaseWhileTheProcessIsThere(t *testing.T) {
	b, a, c, w := simple(t, func(o *Config) { o.Reconcile, o.Patience = 100*time.Millisecond, time.Hour })
	run := b.run(w, fake.Waits)
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	b.reaches(run, statemachine.RunUnknownOutcome)
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	back := tell(a, "fake")
	back.say(run, domain.PhaseRunning, nil) // Whatever is done to end it.
	var looks atomic.Int32
	back.checked = func(ctx context.Context) {
		if _, limited := ctx.Deadline(); !limited { // As in the test before.
			looks.Add(1)
		}
	}
	b.attach("one", back)
	b.until("the workspace is on hold", func() bool {
		space, _, err := b.b.Workspace(t.Context(), b.tenant, w)
		if err != nil {
			t.Fatal(err)
		}
		return space.State == statemachine.WorkspaceQuarantined
	})
	if err := b.hold(w, false); err != nil {
		t.Fatal(err)
	}
	next := b.run(w, "true")
	attempt := b.look(next).Last.ID
	b.until("the next run has looked twice or started", func() bool { return looks.Load() > 1 || a.Starts()[attempt] > 0 })
	if a.Starts()[attempt] > 0 {
		t.Error("it started beside the process")
	}
	back.say(run, domain.PhaseIndeterminate, nil)
	b.closes(next, domain.Succeeded)
}

// The table refuses a settlement in a mode in which no person acts, whatever the program checks.
func TestSettlementModes(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run, _ := b.open(w, c, tell(a, "fake"))
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	for mode, good := range map[string]bool{
		"ask": true, "plan": true, "edit": true, "agent": false, "autonomous": false, "security": false, "forensics": false, "": false,
	} {
		if _, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.run_settlements SET mode=$1", mode); (err == nil) != good {
			t.Errorf("the mode %q: %v", mode, err)
		}
	}
}

// One settlement about which the worker gives only errors does not hide the others.
func TestReviewGoesOnAfterAnError(t *testing.T) {
	b, a, c, w := simple(t, func(o *Config) { o.Reconcile = 100 * time.Millisecond })
	second := b.workspace(b.backendID())
	one, two := b.run(w, fake.Waits), b.run(second, fake.Waits)
	b.reaches(one, statemachine.RunRunning)
	b.reaches(two, statemachine.RunRunning)
	c.cut()
	attempt := ""
	for _, run := range []string{one, two} { // In this order, which is the order of the review.
		b.reaches(run, statemachine.RunUnknownOutcome)
		q := b.statement(run, domain.ProcessEnded, nil)
		b.settle(q)
		attempt = q.Attempt
	}
	back := tell(a, "fake")
	back.silent = one
	b.attach("one", back)
	b.until("the second one is contradicted", func() bool {
		s, err := b.settlement(attempt)
		if err != nil {
			t.Fatal(err)
		}
		return s.Contradicted != nil
	})
}

// If the answer to a settlement was lost, the same request asks the worker again too.
func TestSameSettlementAsksAgain(t *testing.T) {
	b, a, c, w := simple(t, nil)
	worker := tell(a, "fake")
	var questions atomic.Int64
	worker.asked = func(context.Context, string) { questions.Add(1) }
	run, _ := b.open(w, c, worker)
	q := b.statement(run, domain.ProcessEnded, nil)
	b.settle(q)
	quiet := func() bool {
		b.b.mu.Lock()
		defer b.b.mu.Unlock()
		return len(b.b.reviews) == 0 && b.b.drivers[run] == nil
	}
	b.until("nobody asks any more", quiet)
	before := questions.Load()
	b.settle(q)
	b.until("the worker is asked again", func() bool { return questions.Load() > before })
}

// A hold is not touched by a settlement. The workspace is free after its release.
func TestSettleOnHold(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run, _ := b.open(w, c, tell(a, "fake"))
	if err := b.hold(w, true); err != nil {
		t.Fatal(err)
	}
	// The broker looks at the run again because of the hold and stores what it found. What a person decided
	// before that would be refused, since more is known then.
	b.until("the report after the hold", func() bool {
		r, err := b.report(run)
		return err == nil && len(r.Retained) == 1 && r.Retained[0].Ref == b.look(run).Last.ID
	})
	b.settle(b.statement(run, domain.ProcessEnded, nil))
	b.isUnknown(run)
	b.spaceIs(w, statemachine.WorkspaceQuarantined)
	if err := b.hold(w, false); err != nil {
		t.Fatal(err)
	}
	b.spaceIs(w, statemachine.WorkspaceIdle)
}

// Another run of the workspace whose outcome is unknown keeps it blocked.
func TestSettleOneOfTwo(t *testing.T) {
	b, a, c, w := simple(t, nil)
	one, two := b.run(w, fake.Waits), b.run(w, fake.Waits)
	b.reaches(one, statemachine.RunRunning)
	b.reaches(two, statemachine.RunRunning)
	c.cut()
	worker := tell(a, "fake")
	for _, run := range []string{one, two} {
		worker.say(run, domain.PhaseIndeterminate, nil)
	}
	b.attach("one", worker)
	for _, run := range []string{one, two} {
		b.reaches(run, statemachine.RunUnknownOutcome)
		b.leaves(run, mayStillRun)
	}
	b.settle(b.statement(one, domain.ProcessEnded, nil))
	b.isUnknown(one)
	b.spaceIs(w, statemachine.WorkspaceInUse)
	b.blocked(w, two)
	b.settle(b.statement(two, domain.ProcessEnded, nil))
	b.spaceIs(w, statemachine.WorkspaceIdle)
}

// A review that has read its list goes through it once more if a run is settled meanwhile. Otherwise nobody
// would look for the process of that run until the worker connects again.
func TestReviewLooksAgain(t *testing.T) {
	b, a, c, w := simple(t, nil)
	second := b.workspace(b.backendID())
	one, two := b.run(w, fake.Waits), b.run(second, fake.Waits)
	b.reaches(one, statemachine.RunRunning)
	b.reaches(two, statemachine.RunRunning)
	c.cut()
	worker := tell(a, "fake")
	worker.say(one, domain.PhaseIndeterminate, nil)
	worker.say(two, domain.PhaseIndeterminate, nil)
	_, c = b.attach("one", worker)
	for _, run := range []string{one, two} {
		b.reaches(run, statemachine.RunUnknownOutcome)
		b.leaves(run, mayStillRun)
	}
	b.settle(b.statement(one, domain.ProcessEnded, nil))
	c.cut()

	back := tell(a, "fake")
	back.say(one, domain.PhaseIndeterminate, nil)
	back.say(two, domain.PhaseIndeterminate, nil)
	asked, goOn := make(chan struct{}), make(chan struct{})
	var first sync.Once
	back.asked = func(_ context.Context, run string) {
		if run == one { // Only the review asks about a closed run.
			first.Do(func() {
				close(asked)
				<-goOn
			})
		}
	}
	b.attach("one", back)
	<-asked
	q := b.statement(two, domain.ProcessEnded, nil)
	b.settle(q)
	back.say(two, domain.PhaseRunning, nil) // It turns up after all.
	close(goOn)
	b.until("the second one is contradicted", func() bool {
		s, err := b.settlement(q.Attempt)
		if err != nil {
			t.Fatal(err)
		}
		return s.Contradicted != nil
	})
	b.spaceIs(second, statemachine.WorkspaceQuarantined)
	b.spaceIs(w, statemachine.WorkspaceIdle)
}

// A review does not take an answer that it cannot read for "nothing is there". It looks at the other runs, and
// asks again.
func TestReviewCannotReadAnswer(t *testing.T) {
	b, a, c, w := simple(t, nil)
	second := b.workspace(b.backendID())
	one, two := b.run(w, fake.Waits), b.run(second, fake.Waits)
	b.reaches(one, statemachine.RunRunning)
	b.reaches(two, statemachine.RunRunning)
	c.cut()
	worker := tell(a, "fake")
	worker.say(one, domain.PhaseIndeterminate, nil)
	worker.say(two, domain.PhaseIndeterminate, nil)
	_, c = b.attach("one", worker)
	attempt := map[string]string{}
	for _, run := range []string{one, two} {
		b.reaches(run, statemachine.RunUnknownOutcome)
		b.leaves(run, mayStillRun)
		q := b.statement(run, domain.ProcessEnded, nil)
		b.settle(q)
		attempt[run] = q.Attempt
	}
	c.cut()

	contradicted := func(run string) bool {
		s, err := b.settlement(attempt[run])
		if err != nil {
			t.Fatal(err)
		}
		return s.Contradicted != nil
	}
	// Whichever comes first in the list, the other one is looked at.
	back := tell(a, "fake")
	var questions atomic.Int64
	back.asked = func(_ context.Context, run string) {
		if run == one {
			questions.Add(1)
		}
	}
	back.say(one, "a phase of a newer worker", nil)
	back.say(two, domain.PhaseRunning, nil)
	b.attach("one", back)
	b.until("the second one is contradicted", func() bool { return contradicted(two) })
	if contradicted(one) {
		t.Error("an answer that cannot be read contradicts a settlement")
	}
	back.say(two, domain.PhaseIndeterminate, nil) // Only the first one is a reason to ask again now.
	// The next question can still belong to the look that saw the second one running, and the one after it to the
	// first look without that. A third one is there only because of the answer that cannot be read.
	before := questions.Load()
	b.until("the worker is asked again", func() bool { return questions.Load() >= before+3 })
	back.say(one, domain.PhaseRunning, nil)
	b.until("the first one is contradicted", func() bool { return contradicted(one) })
	b.spaceIs(w, statemachine.WorkspaceQuarantined)
	b.spaceIs(second, statemachine.WorkspaceQuarantined)
}

// The answer to a caller shows what was stated, and the two events, without the words of the reason.
func TestSettlementInAnswers(t *testing.T) {
	at := time.Now()
	s := toSettlement(store.Settlement{
		Attempt: "att", Decision: "dec", Principal: "usr", Statement: domain.MachineRestarted, Reason: why, Worker: domain.OtherRecords, At: at, Contradicted: &at,
	})
	text, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(text), why) || s.AttemptId != "att" || s.DecisionRef != "dec" || s.PrincipalId != "usr" || s.Worker != "other_records" ||
		s.Statement.String() != "SETTLEMENT_STATEMENT_MACHINE_RESTARTED" || s.SettledAt == nil || s.ContradictedAt == nil {
		t.Errorf("%s", text)
	}
}
