package broker

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	rpc "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
)

// This test program is also the supervisor of what it starts.
func TestMain(m *testing.M) {
	supervisor.Handle()
	os.Exit(m.Run())
}

// simple is a bench with one fake backend and one workspace.
func simple(t *testing.T, change func(*Config)) (b *bench, a *fake.Adapter, c *cable, workspace string) {
	t.Helper()
	b = newBench(t, change)
	a = scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
	id, c := b.attach("one", a)
	return b, a, c, b.workspace(id)
}

func TestRunToTheEnd(t *testing.T) {
	b, a, _, w := simple(t, nil)
	run := b.run(w, "echo", "hello")
	r := b.closes(run, domain.Succeeded)
	same(t, "states", b.states(run), "accepted provisioning ready running exited cleaning_up closed")
	if r.Project != b.project || r.Principal != b.person || r.Mode != "agent" || r.Last.Exit == nil || r.Last.Started == nil || r.Last.Boot != "fake" {
		t.Errorf("%+v", r)
	}
	var kinds []string
	err := b.b.Events(t.Context(), b.tenant, run, 0, true, func(_ store.Run, some []store.Event) error {
		for _, e := range some {
			if e.Type != events.RunStateChanged {
				kinds = append(kinds, string(e.Type))
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	same(t, "events", kinds, "run.process.started run.output.recorded run.process.exited runtime.cleanup.completed")
	err = b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
		refs, err := tx.Artifacts(t.Context(), run, "", 10)
		if len(refs) != 1 || refs[0].Size != 6 {
			t.Errorf("artifacts: %+v", refs)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	// 4A-F14. Nobody has looked through the output yet, and nobody has asked for it to be kept longer.
	var marks []string
	if err := b.db.Owner.QueryRow(t.Context(), "SELECT array_agg(redaction_state||'/'||retention_class) FROM runtime.artifacts").Scan(&marks); err != nil {
		t.Fatal(err)
	}
	same(t, "what is stored about the artifact", marks, "not_reviewed/standard")
	if space, _, err := b.b.Workspace(t.Context(), b.tenant, w); err != nil || space.State != statemachine.WorkspaceIdle {
		t.Errorf("the workspace is %s, %v", space.State, err)
	}
	b.closes(b.run(w, "false"), domain.Failed)
	missing := b.closes(b.run(w, "no-such-program"), "")
	if missing.Reason != domain.NotFound || missing.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("a program that is not there: %s, %s", missing.Reason, missing.Last.State)
	}
	once(t, a)
}

// 4A-N01 and 4A-F04.
func TestOneKeyOneRun(t *testing.T) {
	b, a, _, w := simple(t, nil)
	q := b.request(command(w, "true"))
	ids := make([]string, 100)
	var all sync.WaitGroup
	for i := range ids {
		all.Go(func() {
			r, err := b.b.CreateRun(t.Context(), b.tenant, q)
			if err != nil {
				t.Error(err)
			}
			ids[i] = r.ID
		})
	}
	all.Wait()
	for _, id := range ids {
		if id != ids[0] {
			t.Fatalf("two runs: %s and %s", id, ids[0])
		}
	}
	var rows int
	if err := b.db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.runs").Scan(&rows); err != nil || rows != 1 {
		t.Fatalf("%d rows, %v", rows, err)
	}
	b.closes(ids[0], domain.Succeeded)
	if n := len(a.Starts()); n != 1 {
		t.Errorf("%d attempts were started", n)
	}
	once(t, a)

	other := b.request(command(w, "false"))
	other.Key = q.Key
	_, err := b.b.CreateRun(t.Context(), b.tenant, other)
	refuses(t, "the key with another spec", err, domain.KeyReused)
	again := q
	again.Key = newKey()
	_, err = b.b.CreateRun(t.Context(), b.tenant, again)
	refuses(t, "the decision for a second run", err, domain.DecisionRequired)
	again.Key = "short"
	_, err = b.b.CreateRun(t.Context(), b.tenant, again)
	refuses(t, "a short key", err, domain.Invalid)
}

func TestOneKeyOneWorkspace(t *testing.T) {
	b, _, _, _ := simple(t, nil)
	q := b.workspaceRequest(b.backendID(), domain.Trusted)
	ids := make([]string, 20)
	var all sync.WaitGroup
	for i := range ids {
		all.Go(func() {
			w, err := b.b.CreateWorkspace(t.Context(), b.tenant, q)
			if err != nil {
				t.Error(err)
			}
			ids[i] = w.ID
		})
	}
	all.Wait()
	for _, id := range ids {
		if id != ids[0] {
			t.Fatalf("two workspaces: %s and %s", id, ids[0])
		}
	}
	other := b.workspaceRequest(b.backendID(), domain.Trusted)
	other.Key, other.IdleTTL = q.Key, time.Minute
	_, err := b.b.CreateWorkspace(t.Context(), b.tenant, other)
	refuses(t, "the key with other properties", err, domain.KeyReused)
	other.Key = newKey()
	_, err = b.b.CreateWorkspace(t.Context(), b.tenant, other)
	refuses(t, "a decision for another idle time", err, domain.DecisionRequired)
}

// backendID is the ID of the only backend.
func (b *bench) backendID() string {
	b.Helper()
	var id string
	err := b.b.Store.In(b.Context(), b.tenant, func(tx *store.Tx) error {
		all, err := tx.Backends(b.Context(), "", 1)
		if len(all) == 1 {
			id = all[0].ID
		}
		return err
	})
	if err != nil || id == "" {
		b.Fatal("no backend: ", err)
	}
	return id
}

// 4A-F05: nothing starts without a decision about exactly this.
func TestDecisions(t *testing.T) {
	b, a, _, w := simple(t, nil)
	create := func(change func(*RunRequest)) error {
		q := b.request(command(w, "true"))
		change(&q)
		_, err := b.b.CreateRun(t.Context(), b.tenant, q)
		return err
	}
	refuses(t, "no decision", create(func(q *RunRequest) { q.Decision = "" }), domain.DecisionRequired)
	refuses(t, "an unknown one", create(func(q *RunRequest) { q.Decision = domain.NewID(domain.Decision) }), domain.DecisionRequired)
	refuses(t, "one for another command", create(func(q *RunRequest) { q.Spec.Command.Argv = []string{"false"} }), domain.DecisionRequired)
	other := b.workspace(b.backendID())
	refuses(t, "one for another workspace", create(func(q *RunRequest) { q.Spec.WorkspaceID = other }), domain.DecisionRequired)
	change := func(f func(*policy.Grant)) func(*RunRequest) {
		return func(q *RunRequest) {
			for k, g := range b.desk.grants {
				if k.Ref == q.Decision {
					f(&g)
					b.desk.grants[k] = g
				}
			}
		}
	}
	refuses(t, "one for another project", create(change(func(g *policy.Grant) { g.Project = domain.NewID(domain.Project) })), domain.DecisionRequired)

	// A grant that ends while the run waits for its backend.
	soon := time.Now().Add(-time.Second)
	q := b.request(command(w, "true"))
	change(func(g *policy.Grant) { g.Until = &soon })(&q)
	r, err := b.b.CreateRun(t.Context(), b.tenant, q)
	if err != nil {
		t.Fatal(err)
	}
	if r = b.closes(r.ID, ""); r.Reason != domain.DecisionRequired {
		t.Errorf("after the end of its grant: %s", r.Reason)
	}
	if n := len(a.Starts()); n != 0 {
		t.Errorf("%d attempts were started", n)
	}
}

// A decision is good for a start until it expires, also when the run has waited for its backend. This
// goes through the verifier, since the broker knows only what that tells it.
func TestDecisionExpiresWhileWaiting(t *testing.T) {
	b, a, c, w := simple(t, nil)
	folder := t.TempDir()
	v, err := policy.NewStaticDevVerifier("test", folder)
	if err != nil {
		t.Fatal(err)
	}
	q := b.request(command(w, "true"))
	expires := time.Now().Add(time.Hour)
	for r := range b.desk.grants {
		if r.Ref != q.Decision {
			continue
		}
		var d policy.Document
		d.Decision.ID, d.Decision.Effect, d.Decision.Action = r.Ref, "allow", r.Action
		d.Decision.Resource.ID, d.Decision.Resource.Tenant = r.Resource, r.Tenant
		d.Binding.Hash, d.Binding.Project, d.Binding.Principal, d.Binding.Mode = r.Hash, b.project, b.person, "agent"
		d.Binding.Grant, d.Binding.Expires = "grant-1", expires
		content, err := json.Marshal(d)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(folder, r.Ref+".json"), content, 0o600); err != nil {
			t.Fatal(err)
		}
		if b.desk.grants[r], err = v.Verify(t.Context(), r); err != nil {
			t.Fatal(err)
		}
	}
	c.cut()
	r, err := b.b.CreateRun(t.Context(), b.tenant, q)
	if err != nil {
		t.Fatal(err)
	}
	if until := b.look(r.ID).Last.Until; until == nil || until.Sub(expires).Abs() > time.Millisecond {
		t.Errorf("the start is allowed until %v instead of %s", until, expires)
	}
	// It ends now, while the run waits, and not when a clock says so.
	if _, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.run_attempts SET valid_until=clock_timestamp()"); err != nil {
		t.Fatal(err)
	}
	b.attach("one", a)
	if r = b.closes(r.ID, ""); r.Reason != domain.DecisionRequired || r.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("%s, %s", r.Reason, r.Last.State)
	}
	if n := len(a.Starts()); n != 0 {
		t.Errorf("%d attempts were started", n)
	}
}

// A decision can end while a start waits for the locks of the limits. The test holds one of them until
// the broker waits for it, and only then ends the decision, so nothing depends on how fast anything is.
func TestDecisionEndsBehindLock(t *testing.T) {
	const tenants, backends = "runtime.tenant_scopes", "runtime.backends"
	for name, c := range map[string]struct {
		table string
		ends  bool
	}{
		"the lock of the organization":      {tenants, true},
		"the lock of the backend":           {backends, true},
		"a decision that goes on is enough": {backends, false},
	} {
		t.Run(name, func(t *testing.T) {
			// Without the health and the sweep nobody but the run waits for the lock.
			b, a, _, w := simple(t, func(c *Config) { c.Health, c.Sweep = time.Hour, time.Hour })
			ctx := t.Context()
			held, err := b.db.Owner.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer held.Rollback(context.Background())
			if _, err := held.Exec(ctx, "SELECT 1 FROM "+c.table+" FOR NO KEY UPDATE"); err != nil {
				t.Fatal(err)
			}
			run := b.run(w, "true")
			b.until("the start waits for the lock", func() bool {
				var waits bool
				err := b.db.Owner.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)))", held.Conn().PgConn().PID()).Scan(&waits)
				if err != nil {
					t.Fatal(err)
				}
				return waits
			})
			until := "clock_timestamp()"
			if !c.ends {
				until += "+interval '1 hour'"
			}
			if _, err := b.db.Owner.Exec(ctx, "UPDATE runtime.run_attempts SET valid_until="+until); err != nil {
				t.Fatal(err)
			}
			if err := held.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if !c.ends {
				b.closes(run, domain.Succeeded)
				once(t, a)
				return
			}
			if r := b.closes(run, ""); r.Reason != domain.DecisionRequired || r.Last.State != statemachine.AttemptNotStarted {
				t.Errorf("%s, %s", r.Reason, r.Last.State)
			}
			if n := len(a.Starts()); n != 0 {
				t.Errorf("%d attempts were started", n)
			}
		})
	}
}

// A run that waits for a place does not wait longer than its decision lasts, even if no place gets free.
func TestDecisionEndsWithoutPlace(t *testing.T) {
	b, a, _, w := simple(t, func(c *Config) { c.PerTenant = 1 })
	busy := b.run(w, "sleep", "30")
	b.reaches(busy, statemachine.RunRunning)
	run := b.run(w, "true")
	if _, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.run_attempts SET valid_until=clock_timestamp() WHERE state='created'"); err != nil {
		t.Fatal(err)
	}
	if r := b.closes(run, ""); r.Reason != domain.DecisionRequired || r.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("%s, %s", r.Reason, r.Last.State)
	}
	if r := b.look(busy); r.State != statemachine.RunRunning {
		t.Errorf("the other run is %s", r.State)
	}
	b.cancel(busy, domain.Graceful)
	b.closes(busy, domain.Cancelled)
	if n := len(a.Starts()); n != 1 {
		t.Errorf("%d attempts were started", n)
	}
}

// The patience with a missing backend counts from the moment a run finds it missing, however long the
// run has waited before. The test takes the steps of the driver itself, so it also decides when they
// happen. A new driver knows nothing of earlier times, like that of a broker that has just started.
func TestPatienceCountsFromTheBreak(t *testing.T) {
	b, a, c, w := simple(t, func(c *Config) { c.PerTenant = 1 })
	other := b.workspace(b.backendID())
	run := b.run(w, "false")
	r := b.closes(run, domain.Failed)
	d := &driver{b: b.b, tenant: b.tenant, run: run, wake: make(chan struct{}, 1)}
	b.until("the driver of the broker has left", func() bool {
		b.b.mu.Lock()
		defer b.b.mu.Unlock()
		if b.b.drivers[run] != nil {
			return false
		}
		b.b.drivers[run] = d.wake
		return true
	})
	step := func() store.Run {
		t.Helper()
		select {
		case d.wake <- struct{}{}: // So the step does not pause.
		default:
		}
		if _, err := d.step(); err != nil {
			t.Fatal(err)
		}
		return b.look(run)
	}
	// resumed starts another attempt while the backend is away, and takes its first step an hour later.
	resumed := func() {
		t.Helper()
		if _, err := b.b.ResumeRun(t.Context(), b.tenant, run, r.Last.ID, b.decide(policy.ResumeRun, run, r.SpecHash)); err != nil {
			t.Fatal(err)
		}
		if _, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.runs SET state_since=state_since-interval '1 hour' WHERE state='accepted'"); err != nil {
			t.Fatal(err)
		}
		if r = step(); r.State != statemachine.RunAccepted {
			t.Fatalf("a run that has waited for an hour is %s (%s) at the first look without a backend", r.State, r.Reason)
		}
	}
	ends := func() {
		t.Helper()
		for limit := time.Now().Add(40 * time.Second); r.State != statemachine.RunClosed; r = step() {
			if time.Now().After(limit) {
				t.Fatalf("the run is still %s", r.State)
			}
		}
	}

	// A short break, while another run has the only place.
	busy := b.run(other, "sleep", "30")
	b.reaches(busy, statemachine.RunRunning)
	c.cut()
	resumed()
	_, c = b.attach("one", a)
	if r = step(); r.State != statemachine.RunAccepted || !d.missing.IsZero() {
		t.Errorf("the backend is back: %s, missing since %v", r.State, d.missing)
	}
	b.cancel(busy, domain.Graceful)
	b.closes(busy, domain.Cancelled)
	ends()
	if r.Result != domain.Failed || r.Last.No != 2 || len(a.Starts()) != 3 {
		t.Errorf("after a short break: %q, attempt %d, %d starts", r.Result, r.Last.No, len(a.Starts()))
	}

	c.cut()
	resumed()
	d.missing = d.missing.Add(-b.b.Patience) // The break lasts too long.
	if r = step(); r.State != statemachine.RunFailed || r.Reason != domain.BackendUnavailable {
		t.Errorf("after a long break: %s, %s", r.State, r.Reason)
	}
	_, c = b.attach("one", a)
	ends()

	c.cut()
	resumed() // The next attempt has a patience of its own.
	b.attach("one", a)
	ends()
	if r.Result != domain.Failed || len(a.Starts()) != 4 {
		t.Errorf("after another short break: %q, %d starts", r.Result, len(a.Starts()))
	}
	once(t, a)
}

func (b *bench) cancel(run string, mode domain.CancelMode) store.Run {
	b.Helper()
	r, err := b.b.CancelRun(b.Context(), b.tenant, run, mode, "svc_test")
	if err != nil {
		b.Fatal(err)
	}
	return r
}

// 4A-F10.
func TestCancel(t *testing.T) {
	b, a, c, w := simple(t, nil)
	t.Run("graceful", func(t *testing.T) {
		run := b.run(w, "sleep", "30")
		b.reaches(run, statemachine.RunRunning)
		if r := b.cancel(run, domain.Graceful); r.State != statemachine.RunStopping {
			t.Errorf("the answer says %s", r.State)
		}
		b.cancel(run, domain.Graceful) // Twice is once.
		b.closes(run, domain.Cancelled)
		same(t, "states", b.states(run), "accepted provisioning ready running stopping exited cleaning_up closed")
		if r := b.cancel(run, domain.Terminate); r.State != statemachine.RunClosed || r.Result != domain.Cancelled || r.CancelMode != domain.Graceful {
			t.Errorf("a cancel after the end changed the run: %+v", r)
		}
	})
	t.Run("terminate after graceful", func(t *testing.T) {
		run := b.run(w, fake.Stubborn)
		b.reaches(run, statemachine.RunRunning)
		b.cancel(run, domain.Graceful)
		time.Sleep(100 * time.Millisecond)
		if r := b.look(run); r.State != statemachine.RunStopping {
			t.Errorf("a stubborn run is %s", r.State)
		}
		b.cancel(run, domain.Terminate)
		b.closes(run, domain.Killed)
	})
	t.Run("timeout", func(t *testing.T) {
		s := command(w, "sleep", "30")
		s.Limits.WallTimeoutMS = &domain.Limit{Value: 100, Required: true}
		r, err := b.b.CreateRun(t.Context(), b.tenant, b.request(s))
		if err != nil {
			t.Fatal(err)
		}
		b.closes(r.ID, domain.TimedOut)
	})
	t.Run("at once", func(t *testing.T) {
		// Wherever the cancel hits, the run ends and says why.
		for range 20 {
			run := b.run(w, "sleep", "30")
			time.Sleep(rand.N(8 * time.Millisecond))
			b.cancel(run, domain.Graceful)
			b.closes(run, domain.Cancelled)
		}
	})
	t.Run("while disconnected", func(t *testing.T) {
		run := b.run(w, "sleep", "30")
		b.reaches(run, statemachine.RunRunning)
		c.cut()
		b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
		waiting := b.run(w, "true")
		b.cancel(waiting, domain.Graceful)
		b.closes(waiting, domain.Cancelled)
		same(t, "states without a backend", b.states(waiting), "accepted exited cleaning_up closed")
		b.cancel(run, domain.Graceful)
		b.attach("one", a)
		b.closes(run, domain.Cancelled)
	})
	once(t, a)
}

// 4A-F06 and 4A-F07.
func TestNoDowngrade(t *testing.T) {
	b, a, c, w := simple(t, func(c *Config) { c.ChooseFake = true })
	create := func(s domain.RunSpec) error {
		_, err := b.b.CreateRun(t.Context(), b.tenant, b.request(s))
		return err
	}
	s := command(w, "true")
	s.Trust = domain.Untrusted
	refuses(t, "an untrusted run on the plain backend", create(s), domain.IsolationRequired)
	s = command(w, "true")
	s.RequiredIsolation = domain.Container
	refuses(t, "a run that asks for a container", create(s), domain.IsolationRequired)
	s = command(w, "true")
	s.Limits.MemoryBytes = &domain.Limit{Value: 1 << 20, Required: true}
	refuses(t, "a limit that is not enforced", create(s), domain.CapabilityUnsatisfied)
	s.Limits.MemoryBytes.Required = false
	if err := create(s); err != nil {
		t.Errorf("a limit that is not required: %v", err)
	}
	_, err := b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest(b.backendID(), domain.Untrusted))
	refuses(t, "an untrusted workspace on the plain backend", err, domain.IsolationRequired)
	for _, trust := range []domain.Trust{domain.Trusted, domain.Untrusted} {
		_, err = b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest("", trust))
		refuses(t, "a backend without isolation is chosen by nobody", err, domain.BackendUnavailable)
	}

	// The backend comes back with less than it had when the run was accepted.
	isolated := scripted(t, t.TempDir(), fake.Report(domain.Container))
	_, wire := b.attach("isolated", isolated)
	q := b.workspaceRequest("", domain.Untrusted)
	space, err := b.b.CreateWorkspace(t.Context(), b.tenant, q)
	if err != nil {
		t.Fatal(err)
	}
	s = command(space.ID, "true")
	refuses(t, "a trusted run in an untrusted workspace", create(s), domain.Invalid)
	s.Trust = domain.Untrusted
	r, err := b.b.CreateRun(t.Context(), b.tenant, b.request(s))
	if err != nil {
		t.Fatal(err)
	}
	b.closes(r.ID, domain.Succeeded)
	wire.cut()
	if r, err = b.b.CreateRun(t.Context(), b.tenant, b.request(s)); err != nil {
		t.Fatal(err)
	}
	report := fake.Report(domain.Container)
	report.Isolation.Status = domain.NotVerified
	isolated.SetReport(report)
	b.attach("isolated", isolated)
	if r = b.closes(r.ID, ""); r.Reason != domain.IsolationRequired || r.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("without isolation the run ended as %s, %s", r.Reason, r.Last.State)
	}
	once(t, a)
	c.cut()
}

// A fake backend may say that it isolates, and does not. Outside of tests somebody has to name it.
func TestFakeHasToBeNamed(t *testing.T) {
	b := newBench(t, nil)
	id, _ := b.attach("isolated", scripted(t, t.TempDir(), fake.Report(domain.VM)))
	_, err := b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest("", domain.Untrusted))
	refuses(t, "a fake backend that the broker chose", err, domain.BackendUnavailable)
	if _, err = b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest(id, domain.Untrusted)); err != nil {
		t.Errorf("one that was named: %v", err)
	}
}

func TestLostConnection(t *testing.T) {
	b, a, c, w := simple(t, nil)
	// One process goes on until the worker is back and one ends before that. Neither ends by itself.
	running, ended := b.run(w, fake.Waits), b.run(w, fake.Waits)
	chatty := b.run(w, fake.Chatty, "300")
	b.reaches(running, statemachine.RunRunning)
	b.reaches(ended, statemachine.RunRunning)
	// All have to be with the worker: one that never arrived there ends as not started.
	b.reaches(chatty, statemachine.RunRunning, statemachine.RunExited, statemachine.RunCleaningUp, statemachine.RunClosed)
	c.cut()
	b.reaches(running, statemachine.RunLost, statemachine.RunReconciling)
	b.reaches(ended, statemachine.RunLost, statemachine.RunReconciling)
	a.Finish(b.look(ended).Last.ID)
	_, c = b.attach("one", a)
	b.reaches(running, statemachine.RunRunning)
	a.Finish(b.look(running).Last.ID)
	b.closes(running, domain.Succeeded)
	b.closes(ended, domain.Succeeded)
	b.closes(chatty, domain.Succeeded)
	same(t, "states of the one that went on", b.states(running), "accepted provisioning ready running lost reconciling running exited cleaning_up closed")
	same(t, "states of the one that ended", b.states(ended), "accepted provisioning ready running lost reconciling exited cleaning_up closed")

	// The answer to a start is lost. The start is not repeated.
	c.loseStart.Store(true)
	run := b.run(w, "echo", "once")
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	b.attach("one", a)
	b.closes(run, domain.Succeeded)
	once(t, a)

	// A start that never arrived. The backend is sure of it, so the run failed without a process.
	never := plug(a)
	never.Adapter = deaf{a}
	b.b.connected(b.backendID()).adapter.(*cable).cut()
	b.until("the backend is gone", func() bool { return b.b.connected(b.backendID()) == nil })
	b.attach("one", never)
	run = b.run(w, "true")
	if r := b.closes(run, ""); r.Reason != domain.BackendUnavailable || r.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("a start that never arrived: %s, %s", r.Reason, r.Last.State)
	}
	if a.Starts()[b.look(run).Last.ID] != 0 {
		t.Error("it was started all the same")
	}
}

// deaf loses every start on the way.
type deaf struct{ backend.Adapter }

func (d deaf) StartRun(context.Context, domain.StartRequest) (domain.AttemptStatus, error) {
	return domain.AttemptStatus{}, domain.Errorf(domain.BackendUnavailable, "lost on the way")
}

// 4A-N04.
func TestBrokerRestart(t *testing.T) {
	b, a, c, w := simple(t, nil)
	runs := []string{b.run(w, fake.Waits), b.run(w, fake.Waits), b.run(w, fake.Chatty, "500"), b.run(w, "sleep", "30")}
	for _, run := range runs[:2] {
		b.reaches(run, statemachine.RunRunning)
	}
	b.cancel(runs[3], domain.Graceful)
	b.b.Close()
	c.cut()
	a.Finish(b.look(runs[1]).Last.ID) // It ends while nobody listens, and the first one goes on.
	b.start()
	b.reaches(runs[0], statemachine.RunLost, statemachine.RunReconciling)
	waiting := b.run(w, "true")
	began := time.Now()
	b.attach("one", a)
	b.reaches(runs[0], statemachine.RunRunning)
	a.Finish(b.look(runs[0]).Last.ID)
	for _, run := range runs[:3] {
		b.closes(run, domain.Succeeded)
	}
	b.closes(runs[3], domain.Cancelled)
	b.closes(waiting, domain.Succeeded)
	if took := time.Since(began); took > 30*time.Second {
		t.Errorf("it took %s", took)
	} else {
		t.Logf("4A-N04: %d runs reconciled and closed %s after the worker came back", len(runs), took.Round(time.Millisecond))
	}
	once(t, a)
}

// 4A-N04 for a connection that breaks again and again: each new one is asked at once.
func TestManyReconnects(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Stubborn) // It does not end before the last of them.
	b.reaches(run, statemachine.RunRunning)
	for i := range 12 {
		c.cut()
		b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
		began := time.Now()
		_, c = b.attach("one", a)
		b.reaches(run, statemachine.RunRunning)
		if took := time.Since(began); took > 5*time.Second {
			t.Fatalf("after connection %d was lost, it took %s", i+1, took)
		}
	}
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
	once(t, a)
}

// asked calls a function while the broker asks about an attempt.
type asked struct {
	backend.Adapter
	meanwhile func()
}

func (a asked) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	s, err := a.Adapter.Attempt(ctx, run, attempt)
	a.meanwhile()
	return s, err
}

// A stop that is asked for while the broker finds out about the run is not forgotten (R20).
func TestCancelWhileAsking(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Forgets)
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	again := plug(a)
	again.Adapter = asked{a, func() { b.cancel(run, domain.Terminate) }}
	b.attach("one", again)
	b.reaches(run, statemachine.RunStopping)
	same(t, "states", b.states(run), "accepted provisioning ready running lost reconciling stopping")
}

// stumbling fails some stops although the connection holds.
type stumbling struct {
	backend.Adapter
	fails *atomic.Int32
}

func (s stumbling) CancelRun(ctx context.Context, r domain.CancelRequest) error {
	if s.fails.Add(-1) >= 0 {
		return domain.Errorf(domain.Internal, "the stop failed")
	}
	return s.Adapter.CancelRun(ctx, r)
}

// A stop that failed at the worker is passed on again.
func TestStopThatFails(t *testing.T) {
	b := newBench(t, nil)
	a := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
	s := stumbling{a, new(atomic.Int32)}
	s.fails.Store(2)
	id, _ := b.attach("one", s)
	run := b.run(b.workspace(id), "sleep", "300")
	b.reaches(run, statemachine.RunRunning)
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
	once(t, a)
}

// prepared is a worker that has every attempt and has not started a process yet.
type prepared struct{ backend.Adapter }

func (prepared) Attempt(_ context.Context, run, attempt string) (domain.AttemptStatus, error) {
	return domain.AttemptStatus{Run: run, Attempt: attempt, Phase: domain.PhasePrepared}, nil
}

func (prepared) Events(ctx context.Context, _, _ string, _ uint64) (<-chan domain.AttemptEvent, error) {
	c := make(chan domain.AttemptEvent)
	go func() { <-ctx.Done(); close(c) }()
	return c, nil
}

func (prepared) CancelRun(context.Context, domain.CancelRequest) error { return nil }

// A stop that was asked for while the worker was away shows as soon as the worker is back, also if the
// process has not started (R21, then R7).
func TestStopBeforeStart(t *testing.T) {
	b, a, c, w := simple(t, nil)
	c.loseStart.Store(true)
	run := b.run(w, "sleep", "300")
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	b.cancel(run, domain.Terminate)
	_, c = b.attach("one", prepared{a})
	b.reaches(run, statemachine.RunStopping)
	c.cut()
	b.until("the backend is gone", func() bool { return b.b.connected(b.backendID()) == nil })
	b.attach("one", a)
	b.closes(run, domain.Killed)
	once(t, a)
}

func (b *bench) resume(run string, previous string) (store.Run, error) {
	b.Helper()
	return b.b.ResumeRun(b.Context(), b.tenant, run, previous, b.decide(policy.ResumeRun, run, b.look(run).SpecHash))
}

// An outcome that nobody can tell is said to be unknown, and nothing is repeated by itself.
func TestUnknownOutcome(t *testing.T) {
	b := newBench(t, nil)
	dir := t.TempDir()
	a := scripted(t, dir, fake.Report(domain.TrustedLocalNone))
	id, c := b.attach("one", a)
	w := b.workspace(id)
	run := b.run(w, fake.Forgets)
	first := b.reaches(run, statemachine.RunRunning).Last
	crash := func() {
		c.cut()
		if err := a.Close(); err != nil {
			t.Fatal(err)
		}
		a = scripted(t, dir, fake.Report(domain.TrustedLocalNone))
		_, c = b.attach("one", a)
	}
	crash()
	r := b.closes(run, "")
	if r.Reason != domain.OutcomeUnknown || r.Last.State != statemachine.AttemptUnknownOutcome {
		t.Errorf("%s, %s", r.Reason, r.Last.State)
	}
	same(t, "states", b.states(run), "accepted provisioning ready running lost reconciling unknown_outcome cleaning_up closed")
	time.Sleep(200 * time.Millisecond)
	if n := len(a.Starts()); n != 0 || b.look(run).State != statemachine.RunClosed {
		t.Error("it was started again without a decision")
	}

	_, err := b.b.ResumeRun(t.Context(), b.tenant, run, first.ID, domain.NewID(domain.Decision))
	refuses(t, "a resume without a decision", err, domain.DecisionRequired)
	_, err = b.resume(run, domain.NewID(domain.Attempt))
	refuses(t, "a resume of another attempt", err, domain.PreconditionFailed)
	decision := b.decide(policy.ResumeRun, run, r.SpecHash)
	for range 2 { // The same request again is the same resume.
		if r, err = b.b.ResumeRun(t.Context(), b.tenant, run, first.ID, decision); err != nil {
			t.Fatal(err)
		}
	}
	if r.Last.No != 2 || r.Last.Parent != first.ID || r.Last.Token != 2 {
		t.Errorf("%+v", r.Last)
	}
	b.reaches(run, statemachine.RunRunning)
	_, err = b.resume(run, r.Last.ID)
	refuses(t, "a resume while it runs", err, domain.InvalidTransition)
	crash()
	b.closes(run, "")

	// The worker comes back without its journal, so its word about the past is worth nothing.
	run = b.run(w, fake.Stubborn)
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	stranger := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
	b.attach("one", stranger)
	if r := b.reaches(run, statemachine.RunUnknownOutcome, statemachine.RunClosed); r.State != statemachine.RunUnknownOutcome || r.Reason != domain.OutcomeUnknown {
		t.Errorf("with another journal: %s, %s", r.State, r.Reason)
	}
	b.leaves(run, "may_still_run") // And so is its word that nothing is left.
}

func TestWorkerNeverReturns(t *testing.T) {
	b, a, c, w := simple(t, func(c *Config) { c.Patience, c.Reconcile = 200*time.Millisecond, 300*time.Millisecond })
	other := b.workspace(b.backendID())
	run := b.run(w, "sleep", "30")
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	r := b.reaches(run, statemachine.RunUnknownOutcome)
	if r.Reason != domain.OutcomeUnknown {
		t.Errorf("%s", r.Reason)
	}
	late := b.closes(b.run(other, "true"), "")
	if late.Reason != domain.BackendUnavailable {
		t.Errorf("without a backend: %s", late.Reason)
	}
	// A stop ends the process once the worker is back. What was said about the run stays.
	b.cancel(run, domain.Terminate)
	b.attach("one", a)
	if r := b.closes(run, ""); r.Reason != domain.OutcomeUnknown {
		t.Errorf("%s", r.Reason)
	}
}

// mute is a worker whose connection holds and that cannot say what became of a run.
type mute struct {
	backend.Adapter
	ended bool // It says that the run has ended, and has no report of it.
	asked func()
}

func (m mute) Attempt(_ context.Context, run, attempt string) (domain.AttemptStatus, error) {
	m.asked()
	if m.ended {
		return domain.AttemptStatus{Run: run, Attempt: attempt, Phase: domain.PhaseFinished}, nil
	}
	return domain.AttemptStatus{}, context.DeadlineExceeded
}

func (m mute) Events(context.Context, string, string, uint64) (<-chan domain.AttemptEvent, error) {
	return nil, context.DeadlineExceeded
}

// The bound of the reconciliation holds for a worker that is there as well.
func TestWorkerCannotSay(t *testing.T) {
	for name, ended := range map[string]bool{"no answer": false, "an end without a report": true} {
		t.Run(name, func(t *testing.T) {
			b, a, c, w := simple(t, func(c *Config) { c.Reconcile = 2 * time.Second })
			run := b.run(w, "sleep", "300")
			b.reaches(run, statemachine.RunRunning)
			c.cut()
			var before atomic.Int32 // Questions while it was still open what became of the run.
			_, c = b.attach("one", mute{a, ended, func() {
				if b.look(run).State == statemachine.RunReconciling {
					before.Add(1)
				}
			}})
			r := b.reaches(run, statemachine.RunUnknownOutcome)
			if before.Load() == 0 {
				t.Error("the worker was not asked before the outcome was called unknown")
			}
			if r.Reason != domain.OutcomeUnknown || r.Last.State != statemachine.AttemptUnknownOutcome {
				t.Errorf("%s, %s", r.Reason, r.Last.State)
			}
			// It can still be stopped.
			c.cut()
			b.attach("one", a)
			b.cancel(run, domain.Terminate)
			b.closes(run, "")
			once(t, a)
		})
	}
}

// A stop reaches a process whose run counts as unknown, whenever it is asked for. The run closes only
// after its process has ended, and that would take five minutes without the stop.
func TestStopAfterUnknownOutcome(t *testing.T) {
	for name, c := range map[string]struct {
		argv []string
		// early is asked for while the run is lost, away while the worker is, and late when it is back.
		early, away, late domain.CancelMode
		hold              bool
	}{
		"before the outcome is unknown":         {argv: []string{"sleep", "300"}, early: domain.Graceful},
		"while the worker is away":              {argv: []string{"sleep", "300"}, away: domain.Graceful},
		"after it is back":                      {argv: []string{"sleep", "300"}, late: domain.Graceful},
		"terminate after graceful":              {argv: []string{fake.Stubborn}, away: domain.Graceful, late: domain.Terminate},
		"while the workspace is held":           {argv: []string{"sleep", "300"}, late: domain.Terminate, hold: true},
		"held, and asked while it was not here": {argv: []string{"sleep", "300"}, away: domain.Terminate, hold: true},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, cable, w := simple(t, nil)
			run := b.run(w, c.argv...)
			last := b.reaches(run, statemachine.RunRunning).Last
			cable.cut()
			b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
			if c.early != "" {
				b.cancel(run, c.early)
			}
			// Only now the time to wait for the worker is over, however long it took to get here.
			b.until("the outcome is unknown", func() bool {
				_, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.runs SET state_since=state_since-interval '1 hour' WHERE state IN ('lost','reconciling')")
				if err != nil {
					t.Fatal(err)
				}
				b.longAgo()
				return b.look(run).State == statemachine.RunUnknownOutcome
			})
			if c.away != "" {
				b.cancel(run, c.away)
			}
			if c.hold {
				if err := b.hold(w, true); err != nil {
					t.Fatal(err)
				}
			}
			b.attach("one", a)
			if c.late != "" {
				time.Sleep(200 * time.Millisecond)
				if s, _ := a.Attempt(t.Context(), run, last.ID); s.Phase != domain.PhaseRunning || b.look(run).State != statemachine.RunUnknownOutcome {
					t.Fatalf("without a stop the process is %s and the run %s", s.Phase, b.look(run).State)
				}
				b.cancel(run, c.late)
			}
			if c.hold {
				b.until("the process has ended", func() bool {
					s, _ := a.Attempt(t.Context(), run, last.ID)
					return s.Phase == domain.PhaseFinished
				})
				if r := b.look(run); r.State != statemachine.RunUnknownOutcome {
					t.Errorf("the hold was not kept: %s", r.State)
				}
				if err := b.hold(w, false); err != nil {
					t.Fatal(err)
				}
			}
			r := b.closes(run, "")
			if r.Reason != domain.OutcomeUnknown || r.Last.State != statemachine.AttemptUnknownOutcome {
				t.Errorf("%s, %s", r.Reason, r.Last.State)
			}
			// It is known to have ended, so there is nothing that a stop could not reach.
			b.cancel(run, domain.Terminate)
			once(t, a)
		})
	}
}

// leaves waits until the newest report of a run names its process with this reason.
func (b *bench) leaves(run, reason string) (process string) {
	b.Helper()
	b.until("the report says "+reason, func() bool {
		var report domain.CleanupReport
		err := b.b.Store.In(b.Context(), b.tenant, func(tx *store.Tx) (err error) {
			report, err = tx.LastCleanup(b.Context(), domain.Run, run)
			return err
		})
		if err != nil && !domain.Is(err, domain.NotFound) {
			b.Fatal(err)
		}
		for _, i := range report.Retained {
			if i.Kind == "process" && i.Reason == reason {
				process = i.Ref
				return true
			}
		}
		return false
	})
	return process
}

// blocked checks that nobody can use or remove a workspace while a process may still run in it, and that
// the run says so.
func (b *bench) blocked(w, run string) {
	b.Helper()
	_, err := b.b.CreateRun(b.Context(), b.tenant, b.request(command(w, "/bin/echo")))
	refuses(b, "another run beside it", err, domain.WorkspaceNotReady)
	err = b.b.files(b.Context(), b.tenant, w, auth.Caller{}, func(context.Context, backend.Files) (*events.FileChange, error) {
		b.Error("the files were used")
		return nil, nil
	})
	refuses(b, "its files", err, domain.WorkspaceNotReady)
	_, err = b.b.DestroyWorkspace(b.Context(), b.tenant, w, 0)
	refuses(b, "destroying it", err, domain.InvalidTransition)
	r := b.look(run)
	if r.State != statemachine.RunUnknownOutcome || r.Result != "" || r.Reason != domain.OutcomeUnknown || !toRun(r, nil).NeedsAttention {
		b.Errorf("the run is shown as %s, %q, %s", r.State, r.Result, r.Reason)
	}
	_, err = b.resume(run, r.Last.ID)
	refuses(b, "a resume beside it", err, domain.OutcomeUnknown)
}

// If nobody can reach what may still run, a stop is refused and does not look as if it had worked. The run
// needs attention and its workspace is not used again, whatever is done to it, until the worker that had
// the run says that nothing is left.
func TestProcessOutOfReach(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Stubborn)
	last := b.reaches(run, statemachine.RunRunning).Last
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	stranger := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)) // With another journal.
	_, c = b.attach("one", stranger)
	if ref := b.leaves(run, "may_still_run"); ref != last.ID {
		t.Errorf("the report names %s", ref)
	}
	impossible := func(when string) {
		t.Helper()
		before := b.look(run)
		_, err := b.b.CancelRun(t.Context(), b.tenant, run, domain.Terminate, "svc_test")
		refuses(t, "a stop that reaches nothing, "+when, err, domain.OutcomeUnknown)
		if r := b.look(run); r.Version != before.Version || r.CancelMode != "" {
			t.Errorf("the refused stop changed the run: %+v", r)
		}
	}
	impossible("at first")
	b.blocked(w, run)

	if err := b.hold(w, true); err != nil {
		t.Fatal(err)
	}
	impossible("on hold")
	if err := b.hold(w, false); err != nil {
		t.Fatal(err)
	}
	b.spaceIs(w, statemachine.WorkspaceInUse)
	impossible("after the hold")
	b.blocked(w, run)

	// However long it was not used, it is not removed.
	if _, err := b.db.Owner.Exec(t.Context(), "UPDATE runtime.workspaces SET last_activity_at=now()-interval '40 days'"); err != nil {
		t.Fatal(err)
	}
	time.Sleep(4 * b.config.Sweep)
	b.spaceIs(w, statemachine.WorkspaceInUse)

	// A restart of the broker forgets nothing.
	b.b.Close()
	c.cut()
	b.start()
	_, c = b.attach("one", stranger)
	impossible("after a restart")
	b.blocked(w, run)

	// The worker that had the run comes back. It still holds the process, so a stop works again.
	c.cut()
	b.until("the stranger is gone", func() bool { return b.b.connected(last.Backend) == nil })
	b.attach("one", a)
	b.leaves(run, "still_runs")
	b.blocked(w, run)
	b.cancel(run, domain.Terminate)
	// It is back in time, so what it says about the end is the outcome.
	if r := b.closes(run, domain.Killed); r.Reason != "" || !r.Last.Recovered {
		t.Errorf("%s, %+v", r.Reason, r.Last)
	}
	b.spaceIs(w, statemachine.WorkspaceIdle)
	b.closes(b.run(w, "true"), domain.Succeeded)
	once(t, a)
}

// A stop that nobody can carry out is refused in a held workspace as well, although nobody has looked for
// the process there.
func TestOutOfReachOnHold(t *testing.T) {
	b, _, c, w := simple(t, nil)
	run := b.run(w, fake.Stubborn)
	b.reaches(run, statemachine.RunRunning)
	if err := b.hold(w, true); err != nil {
		t.Fatal(err)
	}
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)))
	b.leaves(run, "may_still_run")
	_, err := b.b.CancelRun(t.Context(), b.tenant, run, domain.Terminate, "svc_test")
	refuses(t, "a stop that reaches nothing", err, domain.OutcomeUnknown)
	if r := b.look(run); r.State != statemachine.RunUnknownOutcome {
		t.Errorf("the run is %s", r.State)
	}
}

// While it is being found out what became of a run, no other one starts in its workspace: a process that
// nobody can reach may turn up.
func TestNoStartBesideLostRun(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Stubborn)
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	waiting := b.run(w, "true")
	ask, on := make(chan struct{}, 10), make(chan struct{})
	again := plug(a)
	again.Adapter = asked{a, func() { ask <- struct{}{}; <-on }}
	b.attach("one", again)
	<-ask // The worker is there, and has not answered yet.
	time.Sleep(300 * time.Millisecond)
	if r := b.look(waiting); r.State != statemachine.RunAccepted {
		t.Errorf("the other run is %s", r.State)
	}
	close(on)
	b.closes(waiting, domain.Succeeded)
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
	once(t, a)
}

// A lost run keeps its place among those of the tenant, also for other workspaces: its process may go on.
func TestLostRunKeepsItsPlace(t *testing.T) {
	b, a, c, w := simple(t, func(c *Config) { c.PerTenant = 1 })
	other := b.workspace(b.backendID())
	run := b.run(w, "sleep", "300")
	b.reaches(run, statemachine.RunRunning)
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	ask, on := make(chan struct{}, 10), make(chan struct{})
	again := plug(a)
	again.Adapter = asked{a, func() { ask <- struct{}{}; <-on }}
	b.attach("one", again)
	<-ask // The worker is there, and has not answered yet.
	err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
		target, err := tx.Backend(t.Context(), b.backendID(), false)
		if err != nil {
			return err
		}
		free, err := tx.Room(t.Context(), target, b.config.PerTenant)
		if free {
			t.Error("the lost run has given its place away")
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	waiting := b.run(other, "true")
	close(on)
	b.reaches(run, statemachine.RunRunning)
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
	b.closes(waiting, domain.Succeeded)
}

// longAgo makes every loss an hour old, so that whoever comes back is too late.
func (b *bench) longAgo() {
	b.Helper()
	if _, err := b.db.Owner.Exec(b.Context(), "UPDATE runtime.run_attempts SET lost_at=now()-interval '1 hour' WHERE lost_at IS NOT NULL"); err != nil {
		b.Fatal(err)
	}
}

// restarted is a worker that has everything from the time before its restart.
type restarted struct{ backend.Adapter }

func (r restarted) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	in, err := r.Adapter.Events(ctx, run, attempt, from)
	if err != nil {
		return nil, err
	}
	out := make(chan domain.AttemptEvent)
	go func() {
		defer close(out)
		for e := range in {
			e.Recovered = true
			select {
			case out <- e:
			case <-ctx.Done():
				return
			}
		}
	}()
	return out, nil
}

// boaster has a journal of its own and says what another worker knows.
type boaster struct {
	backend.Adapter
	knows backend.Adapter
}

func (s boaster) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	return s.knows.Attempt(ctx, run, attempt)
}

func (s boaster) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	return s.knows.Events(ctx, run, attempt, from)
}

// exits lists what the history of a run says about ends of its process: the state in which the run was
// when each was noted, and whether it is marked as recovered.
func (b *bench) exits(run string) (out []string) {
	b.Helper()
	state := ""
	err := b.b.Events(b.Context(), b.tenant, run, 0, false, func(_ store.Run, some []store.Event) error {
		for _, e := range some {
			switch e.Type {
			case events.RunStateChanged:
				var c events.StateChange
				if err := json.Unmarshal(e.Payload, &c); err != nil {
					return err
				}
				state = c.To
			case events.ProcessExited:
				var x events.Exited
				if err := json.Unmarshal(e.Payload, &x); err != nil {
					return err
				}
				out = append(out, state+"/"+strconv.FormatBool(x.Recovered))
			}
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
	return out
}

// The true result of a run whose worker was away. It is shown if that worker comes back in time, and the
// history keeps that the outcome was unknown before. Otherwise the result is a note, and nothing else.
func TestResultAfterLoss(t *testing.T) {
	const start = "accepted provisioning ready running lost reconciling "
	for name, c := range map[string]struct {
		// other is there before the worker of the run, with another journal.
		other, boasts, late, hold bool
		states, exits             string
		result                    domain.Result
	}{
		"in time": {states: start + "unknown_outcome exited cleaning_up closed", exits: "unknown_outcome/true", result: domain.Succeeded},
		"in time, after another worker": {
			other: true, states: start + "unknown_outcome exited cleaning_up closed", exits: "unknown_outcome/true", result: domain.Succeeded,
		},
		"in time, after one that claims to know": {
			other: true, boasts: true, states: start + "unknown_outcome exited cleaning_up closed", exits: "unknown_outcome/true", result: domain.Succeeded,
		},
		"in time, in a held workspace": {
			hold: true, states: start + "unknown_outcome exited cleaning_up closed", exits: "unknown_outcome/true", result: domain.Succeeded,
		},
		"too late": {late: true, states: start + "unknown_outcome cleaning_up closed", exits: "unknown_outcome/true"},
		"too late, after another worker": {
			other: true, late: true, states: start + "unknown_outcome cleaning_up closed", exits: "unknown_outcome/true",
		},
	} {
		t.Run(name, func(t *testing.T) {
			b, a, cable, w := simple(t, nil)
			run := b.run(w, fake.Waits)
			last := b.reaches(run, statemachine.RunRunning).Last
			cable.cut()
			b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
			a.Finish(last.ID)
			if c.other {
				var other backend.Adapter = scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
				if c.boasts {
					other = boaster{other, a}
				}
				_, cable = b.attach("one", other)
				b.leaves(run, "may_still_run")
				if have := b.exits(run); len(have) != 0 {
					t.Errorf("the other worker was believed: %v", have)
				}
				b.blocked(w, run)
				cable.cut()
				b.until("the other worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
			}
			if c.late {
				b.longAgo()
			}
			if c.hold {
				if err := b.hold(w, true); err != nil {
					t.Fatal(err)
				}
			}
			b.attach("one", restarted{a})
			if c.hold {
				if r := b.reaches(run, statemachine.RunCleaningUp); r.Result != c.result {
					t.Errorf("on hold the result is %q", r.Result)
				}
				if err := b.hold(w, false); err != nil {
					t.Fatal(err)
				}
			}
			r := b.closes(run, c.result)
			same(t, "states", b.states(run), c.states)
			same(t, "ends", b.exits(run), c.exits)
			if shown := c.result != ""; r.Last.Recovered != shown || (r.Last.Exit != nil) != shown || (r.Reason == domain.OutcomeUnknown) == shown ||
				(r.Last.State == statemachine.AttemptFinished) != shown {
				t.Errorf("%q, %+v", r.Reason, r.Last)
			}
			b.spaceIs(w, statemachine.WorkspaceIdle)
			once(t, a)
		})
	}
}

// reading is one subscription to the reports of an attempt that does not give all of them.
type reading struct {
	refused bool
	reports int  // So many come.
	open    bool // Then nothing more comes, instead of the end of the channel.
	gap     bool // The first one is missing.
}

// partly is a worker whose reports are read as planned, one subscription after the other, and whole after that.
type partly struct {
	*fake.Adapter
	mu    *sync.Mutex
	plans *[]reading
}

func (p partly) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	p.mu.Lock()
	var plan *reading
	if len(*p.plans) > 0 {
		plan, *p.plans = &(*p.plans)[0], (*p.plans)[1:]
	}
	p.mu.Unlock()
	if plan == nil {
		return p.Adapter.Events(ctx, run, attempt, from)
	}
	if plan.refused {
		return nil, domain.Errorf(domain.BackendUnavailable, "not now")
	}
	if plan.gap {
		return p.Adapter.Events(ctx, run, attempt, from+1)
	}
	all, err := p.Adapter.Events(ctx, run, attempt, from)
	if err != nil {
		return nil, err
	}
	out := make(chan domain.AttemptEvent)
	go func() {
		defer close(out)
		for range plan.reports {
			select {
			case e := <-all:
				select {
				case out <- e:
				case <-ctx.Done():
					return
				}
			case <-ctx.Done():
				return
			}
		}
		if plan.open {
			<-ctx.Done()
		}
	}()
	return out, nil
}

// The reports of a worker that is back are read to their end before it removes anything, however often the
// reading breaks off. Only a worker that reports something impossible is not asked again.
func TestReportsReadInPart(t *testing.T) {
	const lines = 12 // After two reports, and the end comes after them.
	for name, c := range map[string]struct {
		plans  []reading
		output int
		ends   string
		result domain.Result
	}{
		"the first try is refused":      {[]reading{{refused: true}}, lines, "unknown_outcome/true", domain.Succeeded},
		"it breaks off half way":        {[]reading{{reports: 3}}, lines, "unknown_outcome/true", domain.Succeeded},
		"it breaks off before the end":  {[]reading{{reports: lines}}, lines, "unknown_outcome/true", domain.Succeeded},
		"it breaks off again and again": {[]reading{{reports: 1}, {refused: true}, {}, {reports: 2}, {}}, lines, "unknown_outcome/true", domain.Succeeded},
		// With growing pauses between them, so many tries would take minutes.
		"each try brings one report":   {slices.Repeat([]reading{{reports: 1}}, lines), lines, "unknown_outcome/true", domain.Succeeded},
		"something impossible is told": {[]reading{{gap: true}, {gap: true}, {gap: true}}, 0, "", ""},
		"impossible after half of it":  {[]reading{{reports: 3}, {gap: true}, {gap: true}, {gap: true}}, 3, "", ""},
	} {
		for _, late := range []bool{false, true} {
			t.Run(name+", too late "+strconv.FormatBool(late), func(t *testing.T) {
				b := newBench(t, nil)
				a := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
				// At first the broker hears of the start and of nothing after it.
				p := partly{a, &sync.Mutex{}, &[]reading{{reports: 2, open: true}}}
				id, cable := b.attach("one", p)
				w := b.workspace(id)
				run := b.run(w, fake.Chatty, strconv.Itoa(lines))
				last := b.reaches(run, statemachine.RunRunning).Last
				b.until("the program has ended", func() bool {
					s, _ := a.Attempt(t.Context(), run, last.ID)
					return s.Phase == domain.PhaseFinished
				})
				cable.cut()
				b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
				_, cable = b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)))
				b.leaves(run, "may_still_run")
				cable.cut()
				b.until("the other worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
				if late {
					b.longAgo()
				}
				p.mu.Lock()
				*p.plans = slices.Clone(c.plans)
				p.mu.Unlock()
				b.attach("one", p)
				want := c.result
				if late {
					want = "" // It is a note then.
				}
				r := b.closes(run, want)
				if shown := want != ""; r.Last.Recovered != shown || (r.Last.Exit != nil) != shown || (r.Reason == domain.OutcomeUnknown) == shown {
					t.Errorf("%q, %+v", r.Reason, r.Last)
				}
				same(t, "ends", b.exits(run), c.ends)
				var n int
				if err := b.db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.run_events WHERE type='run.output.recorded'").Scan(&n); err != nil {
					t.Fatal(err)
				}
				if n != c.output {
					t.Errorf("%d parts of the output are noted instead of %d", n, c.output)
				}
				b.spaceIs(w, statemachine.WorkspaceIdle)
				once(t, a)
			})
		}
	}
}

// For as long as a worker does not give its reports, the run stays as it is and nothing is removed. The note
// about its process does not say any more that it may be there.
func TestReportsRefused(t *testing.T) {
	var out lines
	b := newBench(t, func(c *Config) { c.Log = slog.New(slog.NewJSONHandler(&out, nil)) })
	a := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
	p := partly{a, &sync.Mutex{}, &[]reading{{reports: 2, open: true}}}
	id, cable := b.attach("one", p)
	w := b.workspace(id)
	run := b.run(w, fake.Chatty, "1")
	last := b.reaches(run, statemachine.RunRunning).Last
	cable.cut()
	_, cable = b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)))
	b.leaves(run, "may_still_run")
	cable.cut()
	b.until("the other worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
	p.mu.Lock()
	*p.plans = slices.Repeat([]reading{{refused: true}}, 1000)
	p.mu.Unlock()
	_, cable = b.attach("one", p)
	b.until("it was asked three times", func() bool {
		p.mu.Lock()
		defer p.mu.Unlock()
		return len(*p.plans) <= 997
	})
	var report domain.CleanupReport
	err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) (err error) {
		report, err = tx.LastCleanup(t.Context(), domain.Run, run)
		return err
	})
	if err != nil || len(report.Retained)+len(report.Removed) != 0 {
		t.Errorf("%v, %+v", err, report)
	}
	if r := b.look(run); r.State != statemachine.RunUnknownOutcome {
		t.Errorf("the run is %s", r.State)
	}
	b.spaceIs(w, statemachine.WorkspaceInUse)
	// The log says once why nothing goes on, and once more when the worker has come back.
	said := func() (warnings []string) {
		for _, line := range out.all() {
			if strings.Contains(line, "does not give all its reports") {
				warnings = append(warnings, line)
			}
		}
		return warnings
	}
	if warnings := said(); len(warnings) != 1 || !strings.Contains(warnings[0], `"run_id":"`+run+`","phase":"finished","stored_reports":2,"reports_of_worker":4`) {
		t.Errorf("%d warnings: %s", len(warnings), warnings)
	}
	cable.cut()
	b.until("the worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
	b.attach("one", p)
	b.until("the log says it again", func() bool { return len(said()) == 2 })
	p.mu.Lock()
	*p.plans = nil
	p.mu.Unlock()
	b.closes(run, domain.Succeeded)
	once(t, a)
}

// newer is a worker that answers with a phase that this broker does not know, until it is told to stop that.
type newer struct {
	*fake.Adapter
	asked *atomic.Int32
	plain *atomic.Bool
}

func (n newer) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	s, err := n.Adapter.Attempt(ctx, run, attempt)
	if !n.plain.Load() {
		s.Phase = ""
		n.asked.Add(1)
	}
	return s, err
}

// An answer that nobody understands is no reason to remove anything.
func TestUnknownPhase(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Waits)
	last := b.reaches(run, statemachine.RunRunning).Last
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	a.Finish(last.ID)
	_, c = b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)))
	b.leaves(run, "may_still_run")
	c.cut()
	b.until("the other worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
	n := newer{a, &atomic.Int32{}, &atomic.Bool{}}
	b.attach("one", n)
	b.until("it was asked three times", func() bool { return n.asked.Load() >= 3 })
	if r := b.look(run); r.State != statemachine.RunUnknownOutcome {
		t.Errorf("the run is %s", r.State)
	}
	b.leaves(run, "may_still_run")
	b.spaceIs(w, statemachine.WorkspaceInUse)
	n.plain.Store(true)
	b.closes(run, domain.Succeeded)
	once(t, a)
}

// endsAfterAnswer is a worker whose program ends right after it has said that the program still runs.
type endsAfterAnswer struct {
	*fake.Adapter
	once *sync.Once
}

func (e endsAfterAnswer) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	s, err := e.Adapter.Attempt(ctx, run, attempt)
	if s.Phase == domain.PhaseRunning {
		e.once.Do(func() { e.Finish(attempt) })
	}
	return s, err
}

// Between the answer of the worker and the cleanup, the program can end. Its result is heard before anything
// is removed.
func TestEndsBeforeCleanup(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Waits)
	last := b.reaches(run, statemachine.RunRunning).Last
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	_, c = b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)))
	b.leaves(run, "may_still_run")
	c.cut()
	b.until("the other worker is gone", func() bool { return b.b.connected(last.Backend) == nil })
	b.attach("one", endsAfterAnswer{a, &sync.Once{}})
	if r := b.closes(run, domain.Succeeded); r.Reason != "" || !r.Last.Recovered {
		t.Errorf("%s, %+v", r.Reason, r.Last)
	}
	same(t, "ends", b.exits(run), "unknown_outcome/true")
	once(t, a)
}

// A program that still runs when its worker is back goes on, and its outcome never was unknown. What the
// worker learns from its supervisor is marked all the same.
func TestGoesOnAfterRestart(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.run(w, fake.Waits)
	last := b.reaches(run, statemachine.RunRunning).Last
	c.cut()
	b.reaches(run, statemachine.RunLost, statemachine.RunReconciling)
	b.attach("one", restarted{a})
	b.reaches(run, statemachine.RunRunning)
	a.Finish(last.ID)
	if r := b.closes(run, domain.Succeeded); !r.Last.Recovered || r.Reason != "" {
		t.Errorf("%+v", r)
	}
	same(t, "states", b.states(run), "accepted provisioning ready running lost reconciling running exited cleaning_up closed")
	same(t, "ends", b.exits(run), "running/true")
	once(t, a)
}

func TestInTime(t *testing.T) {
	const bound = 15 * time.Minute
	now := time.Now()
	at := func(d time.Duration) *time.Time { u := now.Add(d); return &u }
	d := &driver{b: &Broker{Config: Config{Reconcile: bound}}}
	for name, c := range map[string]struct {
		journal, backend string
		lost             *time.Time
		since            time.Duration
		want             bool
	}{
		"back in time":                       {"j", "b", at(-20 * time.Minute), -6 * time.Minute, true},
		"back too late":                      {"j", "b", at(-20 * time.Minute), -4 * time.Minute, false},
		"back in time and silent too long":   {"j", "b", at(-29 * time.Minute), -16 * time.Minute, false},
		"never away":                         {"j", "b", at(-14 * time.Minute), -time.Hour, true},
		"never away and silent too long":     {"j", "b", at(-16 * time.Minute), -time.Hour, false},
		"another journal":                    {"k", "b", at(-time.Minute), 0, false},
		"another backend":                    {"j", "c", at(-time.Minute), 0, false},
		"nobody knows when the run was lost": {"j", "b", nil, 0, false},
	} {
		r := store.Run{Backend: "b", Last: store.Attempt{Journal: "j", Lost: c.lost}}
		if got := d.inTime(&connection{backend: c.backend, journal: c.journal, since: now.Add(c.since)}, &r); got != c.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}

// realBackend is a bench with a local backend that starts real processes, and one workspace on it.
// Connect connects a worker as this backend once nobody else is connected as it.
func realBackend(t *testing.T, change func(*Config)) (b *bench, a *local.Adapter, config local.Config, connect func(backend.Adapter) *cable, workspace string) {
	t.Helper()
	b = newBench(t, change)
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	config = local.Config{Stage: "test", State: t.TempDir(), Roots: []string{root}, Path: []string{"/bin", "/usr/bin"}, Build: "test"}
	if a, err = local.New(config); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	var id string
	connect = func(a backend.Adapter) *cable {
		c := plug(a)
		t.Cleanup(c.cut)
		b.until("the backend is free", func() bool {
			var err error
			id, err = b.b.Attach(t.Context(), auth.Worker{Tenant: b.tenant, Name: "mac", Kind: domain.Local}, c, c.gone)
			return err == nil
		})
		return c
	}
	connect(a).cut()
	hash, err := RootHash(id, root)
	if err != nil {
		t.Fatal(err)
	}
	permission, err := b.b.AuthorizeRoot(t.Context(), b.tenant, id, root, b.decide(policy.AuthorizeRoot, id, hash))
	if err != nil {
		t.Fatal(err)
	}
	c := connect(a)
	q := b.workspaceRequest(id, domain.Trusted)
	q.Authorization = permission.ID
	hash, _ = q.Hash()
	q.Decision = b.decide(policy.CreateWorkspace, b.project, hash)
	space, err := b.b.CreateWorkspace(t.Context(), b.tenant, q)
	if err != nil {
		t.Fatal(err)
	}
	c.cut()
	return b, a, config, connect, space.ID
}

// The same with a real process.
func TestStopOfRealProcess(t *testing.T) {
	b, a, _, connect, w := realBackend(t, func(c *Config) { c.Reconcile = 300 * time.Millisecond })
	c := connect(a)
	run := b.run(w, "/bin/sleep", "300")
	b.reaches(run, statemachine.RunRunning)
	var pid int
	err := b.db.Owner.QueryRow(t.Context(), "SELECT (payload->>'os_pid')::int FROM runtime.run_events WHERE type='run.process.started'").Scan(&pid)
	if err != nil || pid <= 1 {
		t.Fatal(pid, err)
	}
	c.cut()
	b.reaches(run, statemachine.RunUnknownOutcome)
	connect(a)
	time.Sleep(200 * time.Millisecond)
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("the process ended without a stop: %v", err)
	}
	b.cancel(run, domain.Graceful)
	b.closes(run, "")
	if err := syscall.Kill(pid, 0); err == nil {
		t.Error("the run is closed and its process still runs")
	}
}

// A worker that crashed leaves its process behind, and cannot stop it after its restart. Nothing else is
// done in the workspace, and the run is not resumed, before the process has ended.
func TestProcessOfCrashedWorker(t *testing.T) {
	b, a, config, connect, w := realBackend(t, nil)
	c := connect(a)
	run := b.run(w, "/bin/sleep", "300")
	first := b.reaches(run, statemachine.RunRunning).Last
	// The state folder as a crash leaves it: it has the start of the process, and nobody waits for the end.
	state := t.TempDir()
	journal, err := os.ReadFile(filepath.Join(config.State, "journal.jsonl"))
	if err == nil {
		err = os.WriteFile(filepath.Join(state, "journal.jsonl"), journal, 0o600)
	}
	if err != nil {
		t.Fatal(err)
	}
	c.cut()
	config.State = state
	restarted, err := local.New(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { restarted.Close() })
	c = connect(restarted)
	b.leaves(run, "may_still_run")
	r := b.look(run)
	b.blocked(w, run)
	_, err = b.b.CancelRun(t.Context(), b.tenant, run, domain.Terminate, "svc_test")
	refuses(t, "a stop that cannot reach it", err, domain.OutcomeUnknown)

	c.cut()
	b.until("the worker is away", func() bool { return b.b.connected(r.Backend) == nil })
	if err := a.Close(); err != nil { // It ends its process.
		t.Fatal(err)
	}
	_, err = b.resume(run, first.ID)
	refuses(t, "a resume while nobody can look", err, domain.OutcomeUnknown)
	_, err = b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "/bin/echo")))
	refuses(t, "another run while nobody can look", err, domain.WorkspaceNotReady)
	connect(restarted)
	if r = b.closes(run, ""); r.Reason != domain.OutcomeUnknown || r.Last.State != statemachine.AttemptUnknownOutcome {
		t.Errorf("after the end of the process: %s, %s", r.Reason, r.Last.State)
	}
	if r, err = b.resume(run, first.ID); err != nil || r.Last.No != 2 || r.Last.Parent != first.ID {
		t.Fatalf("a resume after its end: %+v %v", r.Last, err)
	}
	b.reaches(run, statemachine.RunRunning)
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
}

// slow is a backend that waits in the middle of a cleanup.
type slow struct {
	backend.Adapter
	begun, on chan struct{}
}

func (s slow) Cleanup(ctx context.Context, run string) (domain.CleanupReport, error) {
	s.begun <- struct{}{}
	<-s.on
	return s.Adapter.Cleanup(ctx, run)
}

// A hold keeps what is there, so it is not accepted while something is being removed.
func TestHoldDuringCleanup(t *testing.T) {
	b := newBench(t, nil)
	s := slow{scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)), make(chan struct{}, 10), make(chan struct{})}
	id, _ := b.attach("one", s)
	w := b.workspace(id)
	run := b.run(w, "true")
	<-s.begun
	held := make(chan error, 1)
	go func() { held <- b.hold(w, true) }()
	select {
	case err := <-held:
		t.Errorf("the hold was answered while the cleanup went on: %v", err)
		held <- err
	case <-time.After(300 * time.Millisecond):
	}
	close(s.on)
	if err := <-held; err != nil {
		t.Fatal(err)
	}
	if r := b.look(run); r.State != statemachine.RunClosed {
		t.Errorf("the hold was accepted while the run was %s", r.State)
	}
	if space, _, err := b.b.Workspace(t.Context(), b.tenant, w); err != nil || space.State != statemachine.WorkspaceQuarantined {
		t.Errorf("the workspace is %s, %v", space.State, err)
	}
}

// clogged fails the cleanup of one run until it is freed.
type clogged struct {
	backend.Adapter
	run  *atomic.Pointer[string]
	free *atomic.Bool
}

func (c clogged) Cleanup(ctx context.Context, run string) (domain.CleanupReport, error) {
	if one := c.run.Load(); one != nil && *one == run && !c.free.Load() {
		return domain.CleanupReport{}, domain.Errorf(domain.Internal, "the cleanup failed")
	}
	return c.Adapter.Cleanup(ctx, run)
}

// A workspace is in use, and is not removed, while one of its runs is still being cleaned up, also if
// another one has closed.
func TestDestroyDuringCleanup(t *testing.T) {
	b := newBench(t, nil)
	c := clogged{scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone)), new(atomic.Pointer[string]), new(atomic.Bool)}
	id, _ := b.attach("one", c)
	w := b.workspace(id)
	run, other := b.run(w, "sleep", "300"), b.run(w, "sleep", "300")
	c.run.Store(&run)
	b.reaches(run, statemachine.RunRunning)
	b.reaches(other, statemachine.RunRunning)
	b.cancel(run, domain.Terminate)
	b.reaches(run, statemachine.RunCleaningUp)
	b.cancel(other, domain.Terminate)
	b.closes(other, domain.Killed)
	b.spaceIs(w, statemachine.WorkspaceInUse)
	_, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
	refuses(t, "removing a workspace while a run is being cleaned up", err, domain.InvalidTransition)
	c.free.Store(true)
	b.closes(run, domain.Killed)
	b.spaceIs(w, statemachine.WorkspaceIdle)
}

func (b *bench) spaceIs(w string, want statemachine.WorkspaceState) {
	b.Helper()
	if space, _, err := b.b.Workspace(b.Context(), b.tenant, w); err != nil || space.State != want {
		b.Errorf("the workspace is %s and not %s, %v", space.State, want, err)
	}
}

// A worker that has lost its records has removed nothing. Neither the report nor the state looks as if
// it had, and the one that made the workspace can still remove it.
func TestDestroyWithoutRecords(t *testing.T) {
	b := newBench(t, nil)
	dir := t.TempDir()
	a := scripted(t, dir, fake.Report(domain.TrustedLocalNone))
	id, c := b.attach("one", a)
	w, other := b.workspace(id), b.workspace(id)
	gone := func(w string) {
		t.Helper()
		r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
		if err != nil || len(r.Removed) != 1 || len(r.Retained) != 0 {
			t.Errorf("by the worker that made it: %+v %v", r, err)
		}
		b.spaceIs(w, statemachine.WorkspaceTerminated)
	}
	gone(other)
	c.cut()
	a.Close()
	_, c = b.attach("one", scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))) // With another journal.
	for _, when := range []string{"the first time", "again"} {
		r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
		want := domain.CleanupItem{Kind: "file_tree", Ref: w, Reason: "may_still_exist"}
		if err != nil || len(r.Removed) != 0 || !slices.Contains(r.Retained, want) {
			t.Errorf("%s: %+v %v", when, r, err)
		}
		b.spaceIs(w, statemachine.WorkspaceFailed)
	}
	for _, hold := range []bool{true, false} {
		if err := b.hold(w, hold); err != nil {
			t.Fatal(err)
		}
	}
	b.spaceIs(w, statemachine.WorkspaceFailed) // And not usable.
	c.cut()
	b.attach("one", scripted(t, dir, fake.Report(domain.TrustedLocalNone)))
	gone(w)
}

// stuck fails the removal of the first workspace, and of every other one, until each is allowed. Then the
// removal of the first one waits: before its files are removed, or late, after that and before the answer.
type stuck struct {
	backend.Adapter
	first           string
	late            bool
	allowed, others *atomic.Bool
	begun, on       chan struct{}
}

func newStuck(a backend.Adapter, first string, late bool) stuck {
	return stuck{a, first, late, new(atomic.Bool), new(atomic.Bool), make(chan struct{}, 10), make(chan struct{})}
}

func (s stuck) wait() {
	s.begun <- struct{}{}
	<-s.on
}

func (s stuck) DestroyWorkspace(ctx context.Context, id string) (domain.CleanupReport, error) {
	if id == s.first && !s.allowed.Load() || id != s.first && !s.others.Load() {
		return domain.CleanupReport{}, domain.Errorf(domain.Internal, "the removal failed")
	}
	if id == s.first && s.late {
		defer s.wait()
	} else if id == s.first {
		s.wait()
	}
	return s.Adapter.DestroyWorkspace(ctx, id)
}

// fill puts files into a real directory. Kept says whether all of them are there and unchanged.
func fill(t *testing.T, dir string) (kept func() bool) {
	t.Helper()
	files := map[string]string{"notes": "to keep", "src/deep/main.go": "package main\n"}
	for name, content := range files {
		path := filepath.Join(dir, name)
		if err := errors.Join(os.MkdirAll(filepath.Dir(path), 0o700), os.WriteFile(path, []byte(content), 0o600)); err != nil {
			t.Fatal(err)
		}
	}
	return func() bool {
		for name, content := range files {
			if have, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(have) != content {
				return false
			}
		}
		return true
	}
}

// A hold keeps the files of a workspace whose removal the broker had still to repeat, also if it arrives
// while the broker is busy with the removal of another one.
func TestHoldBeforeRemoval(t *testing.T) {
	t.Run("before the files of the other one are gone", func(t *testing.T) { holdBeforeRemoval(t, false) })
	t.Run("after that", func(t *testing.T) { holdBeforeRemoval(t, true) })
}

func holdBeforeRemoval(t *testing.T, late bool) {
	b, a, config, connect, one := realBackend(t, nil)
	s := newStuck(a, one, late)
	connect(s)
	space, _, err := b.b.Workspace(t.Context(), b.tenant, one)
	if err != nil {
		t.Fatal(err)
	}
	two := one
	for b.b.gate(two) == b.b.gate(one) { // Two workspaces can share a gate. The hold would wait then.
		q := b.workspaceRequest(space.Backend, domain.Trusted)
		q.Authorization = space.Authorization
		hash, _ := q.Hash()
		q.Decision = b.decide(policy.CreateWorkspace, b.project, hash)
		made, err := b.b.CreateWorkspace(t.Context(), b.tenant, q)
		if err != nil {
			t.Fatal(err)
		}
		two = made.ID
	}
	if two < one {
		t.Fatal("the broker takes them in the order of their IDs, so the second would come first")
	}
	first, second := filepath.Join(config.Roots[0], one), filepath.Join(config.Roots[0], two)
	fill(t, first)
	kept := fill(t, second)
	for _, w := range []string{one, two} {
		_, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
		refuses(t, "a removal that fails", err, domain.Internal)
		b.spaceIs(w, statemachine.WorkspaceTerminating)
	}
	s.allowed.Store(true)
	<-s.begun // The broker has both on its list, and is at the first one.
	if _, err := os.Stat(first); errors.Is(err, os.ErrNotExist) != late {
		t.Errorf("the first one, at the time of the hold: %v", err)
	}
	if err := b.hold(two, true); err != nil {
		t.Fatal(err)
	}
	s.others.Store(true)
	close(s.on)
	b.until("the first one is gone", func() bool {
		w, _, err := b.b.Workspace(t.Context(), b.tenant, one)
		return err == nil && w.State == statemachine.WorkspaceTerminated
	})
	if _, err := os.Stat(first); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the files of the first one: %v", err)
	}
	time.Sleep(4 * b.config.Sweep)
	gate := b.b.gate(two)
	gate.Lock()
	_, err = b.b.terminate(b.tenant, two)
	gate.Unlock()
	refuses(t, "a removal of what is on hold", err, domain.InvalidTransition)
	b.spaceIs(two, statemachine.WorkspaceQuarantined)
	if !kept() {
		t.Error("the workspace is on hold and its files are not what they were")
	}

	// Nor does the end of the hold remove them. That takes a new request.
	if err := b.hold(two, false); err != nil {
		t.Fatal(err)
	}
	time.Sleep(4 * b.config.Sweep)
	b.spaceIs(two, statemachine.WorkspaceFailed)
	if !kept() {
		t.Error("the files went with the hold")
	}
	if r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, two, 0); err != nil || len(r.Removed) != 1 {
		t.Errorf("a new request: %+v %v", r, err)
	}
	if _, err := os.Stat(second); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("after a new request: %v", err)
	}
}

// A hold that arrives while the files of the same workspace are being removed is too late. It is refused,
// and nothing looks as if it had kept them.
func TestHoldDuringRemoval(t *testing.T) {
	b, a, config, connect, w := realBackend(t, nil)
	s := newStuck(a, w, false)
	s.allowed.Store(true)
	connect(s)
	dir := filepath.Join(config.Roots[0], w)
	fill(t, dir)
	removed := make(chan error, 1)
	go func() {
		r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
		if err == nil && len(r.Removed) != 1 {
			err = errors.New("the report names nothing")
		}
		removed <- err
	}()
	<-s.begun
	held := make(chan error, 1)
	go func() { held <- b.hold(w, true) }()
	select {
	case err := <-held:
		t.Errorf("the hold was answered while the files were being removed: %v", err)
		held <- err
	case <-time.After(300 * time.Millisecond):
	}
	close(s.on)
	if err := <-removed; err != nil {
		t.Error(err)
	}
	refuses(t, "a hold that is too late", <-held, domain.InvalidTransition)
	b.spaceIs(w, statemachine.WorkspaceTerminated)
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("the files: %v", err)
	}
}

// The same if the files could not be removed.
func TestDestroyThatFails(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("nothing stops root from removing a file")
	}
	b, a, config, connect, w := realBackend(t, nil)
	connect(a)
	locked := filepath.Join(config.Roots[0], w, "locked")
	for _, err := range []error{os.Mkdir(locked, 0o700), os.WriteFile(filepath.Join(locked, "file"), nil, 0o600), os.Chmod(locked, 0o500)} {
		if err != nil {
			t.Fatal(err)
		}
	}
	defer os.Chmod(locked, 0o700)
	if r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0); err != nil || len(r.Failed) != 1 || len(r.Removed) != 0 {
		t.Errorf("%+v %v", r, err)
	}
	b.spaceIs(w, statemachine.WorkspaceFailed)
	if err := os.Chmod(locked, 0o700); err != nil {
		t.Fatal(err)
	}
	if r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0); err != nil || len(r.Removed) != 1 {
		t.Errorf("once it can be removed: %+v %v", r, err)
	}
	b.spaceIs(w, statemachine.WorkspaceTerminated)
}

func (b *bench) hold(w string, hold bool) error {
	_, _, err := b.b.Hold(b.Context(), b.tenant, w, hold, "a reason", "svc_test")
	return err
}

// 4A-F08 and 4A-F15.
func TestWorkspaceLife(t *testing.T) {
	b, a, _, w := simple(t, nil)
	run := b.run(w, fake.Waits)
	b.reaches(run, statemachine.RunRunning)
	_, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
	refuses(t, "destroying a workspace in use", err, domain.InvalidTransition)
	if err := b.hold(w, true); err != nil {
		t.Fatal(err)
	}
	refuses(t, "a second hold", b.hold(w, true), domain.InvalidTransition)
	refuses(t, "a release with an active run", b.hold(w, false), domain.InvalidTransition)
	_, err = b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "true")))
	refuses(t, "a run on hold", err, domain.WorkspaceNotReady)
	err = b.b.files(t.Context(), b.tenant, w, auth.Caller{}, func(context.Context, backend.Files) (*events.FileChange, error) {
		t.Error("files of a held workspace were used")
		return nil, nil
	})
	refuses(t, "files on hold", err, domain.WorkspaceNotReady)
	a.Finish(b.look(run).Last.ID)
	b.reaches(run, statemachine.RunCleaningUp)
	report, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
	if err != nil || len(report.Retained) != 1 || report.Retained[0].Reason != "quarantined" || len(report.Removed) != 0 {
		t.Errorf("destroying on hold: %+v, %v", report, err)
	}
	if err := b.hold(w, false); err != nil {
		t.Fatal(err)
	}
	b.closes(run, domain.Succeeded)
	space, _, err := b.b.Workspace(t.Context(), b.tenant, w)
	if err != nil {
		t.Fatal(err)
	}
	_, err = b.b.DestroyWorkspace(t.Context(), b.tenant, w, space.Version+7)
	refuses(t, "destroying another version", err, domain.PreconditionFailed)
	first, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, space.Version)
	if err != nil || len(first.Removed) != 1 {
		t.Fatalf("%+v, %v", first, err)
	}
	if again, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0); err != nil || again.ID != first.ID {
		t.Errorf("destroying twice: %+v, %v", again, err)
	}
	refuses(t, "holding what is gone", b.hold(w, true), domain.InvalidTransition)
	_, err = b.b.CreateRun(t.Context(), b.tenant, b.request(command(w, "true")))
	refuses(t, "a run in what is gone", err, domain.WorkspaceNotReady)

	q := b.workspaceRequest(b.backendID(), domain.Trusted)
	q.IdleTTL = time.Second
	hash, _ := q.Hash()
	q.Decision = b.decide(policy.CreateWorkspace, b.project, hash)
	short, err := b.b.CreateWorkspace(t.Context(), b.tenant, q)
	if err != nil {
		t.Fatal(err)
	}
	b.closes(b.run(short.ID, "true"), domain.Succeeded)
	b.until("the idle workspace is gone", func() bool {
		s, _, err := b.b.Workspace(t.Context(), b.tenant, short.ID)
		return err == nil && s.State == statemachine.WorkspaceTerminated
	})
}

func TestRoom(t *testing.T) {
	t.Run("the limit of the tenant", func(t *testing.T) { room(t, 3, 2) })
	t.Run("the limit of the backend", func(t *testing.T) { room(t, 10, 1) })
}

// room fills one or two backends, each with places for 2 runs, and counts.
func room(t *testing.T, perTenant, backends int) {
	b := newBench(t, func(c *Config) { c.PerTenant = perTenant })
	report := fake.Report(domain.TrustedLocalNone)
	report.MaxConcurrentRuns = 2
	id, _ := b.attach("one", scripted(t, t.TempDir(), report))
	spaces := []string{b.workspace(id)}
	if backends == 2 {
		other, _ := b.attach("two", scripted(t, t.TempDir(), report))
		spaces = append(spaces, b.workspace(other))
	}
	var runs []string
	for i := range 10 {
		runs = append(runs, b.run(spaces[i%backends], "sleep", "0.1"))
	}
	most, mostOfOne := 0, 0
	b.until("all are closed", func() bool {
		var all, one, open int
		err := b.db.Owner.QueryRow(t.Context(), `SELECT count(*) FILTER (WHERE a),coalesce(max(n) FILTER (WHERE a),0),count(*) FILTER (WHERE state<>'closed')
 FROM (SELECT state,state IN ('provisioning','ready','running','stopping','lost','reconciling') a,
  count(*) FILTER (WHERE state IN ('provisioning','ready','running','stopping','lost','reconciling')) OVER (PARTITION BY backend_id) n
  FROM runtime.runs) x`).Scan(&all, &one, &open)
		if err != nil {
			t.Fatal(err)
		}
		most, mostOfOne = max(most, all), max(mostOfOne, one)
		return open == 0
	})
	if most > perTenant || mostOfOne > 2 {
		t.Errorf("%d at the same time, %d of one backend", most, mostOfOne)
	}
	for _, run := range runs {
		b.closes(run, domain.Succeeded)
	}
	t.Logf("at most %d at the same time, %d of one backend", most, mostOfOne)
}

// A report is stored once and in order, and a change of a run needs its newest version.
func TestReports(t *testing.T) {
	b, _, _, w := simple(t, nil)
	run := b.run(w, "sleep", "30")
	b.reaches(run, statemachine.RunRunning)
	ctx := t.Context()
	err := b.b.Store.In(ctx, b.tenant, func(tx *store.Tx) error {
		r, err := tx.Run(ctx, run, true)
		if err != nil {
			return err
		}
		before := r
		again := domain.AttemptEvent{Kind: domain.ProcessExited, Source: r.Last.Source, OccurredAt: time.Now(), Exit: &domain.Exit{}}
		if err := apply(ctx, tx, &r, r.Last.ID, again, true); err != nil || r.LastSeq != before.LastSeq || r.State != before.State {
			t.Errorf("a repeated report changed the run to %s, %d: %v", r.State, r.LastSeq, err)
		}
		again.Source += 2
		refuses(t, "a report after a gap", apply(ctx, tx, &r, r.Last.ID, again, true), domain.Conflict)
		if err := tx.Save(ctx, &r); err != nil {
			return err
		}
		refuses(t, "a change of an old version", tx.Save(ctx, &before), domain.PreconditionFailed)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	b.cancel(run, domain.Terminate)
	b.closes(run, domain.Killed)
}

// Each call needs the permission that is written down here, and there is no other call.
func TestPermissionOfEachCall(t *testing.T) {
	calls := 0
	for permission, names := range map[auth.Permission][]string{
		auth.Read:            {"ListBackends", "GetBackend", "GetWorkspace", "GetRun", "StreamRunEvents", "ListArtifacts", "GetCleanupReport"},
		auth.AuthorizeRoot:   {"AuthorizeLocalRoot", "RevokeLocalAuthorization"},
		auth.ManageWorkspace: {"CreateWorkspace", "DestroyWorkspace"},
		auth.Hold:            {"QuarantineWorkspace", "ReleaseWorkspace"},
		auth.Execute:         {"CreateRun", "CancelRun", "ResumeRun"},
		auth.ReadFiles:       {"ReadFile", "ListFiles", "StatFile"},
		auth.ReadOutput:      {"StreamRunOutput"},
		auth.WriteFiles:      {"CreateFile", "EditFile", "DeleteFile"},
		auth.Settle:          {"SettleRun"},
	} {
		calls += len(names)
		for _, name := range names {
			if have := needs["/"+rpc.CallerServiceName+"/"+name]; have != permission {
				t.Errorf("%s needs %q and not %q", name, have, permission)
			}
		}
	}
	if len(needs) != calls {
		t.Errorf("%d calls have a permission and %d are written down", len(needs), calls)
	}
}

// Another tenant learns nothing, not even that something exists.
func TestOtherTenant(t *testing.T) {
	b, _, _, w := simple(t, nil)
	run := b.run(w, "true")
	last := b.closes(run, domain.Succeeded).Last
	stranger := domain.NewID(domain.Tenant)
	ctx := t.Context()
	_, _, err := b.b.Run(ctx, stranger, run)
	refuses(t, "the run", err, domain.NotFound)
	_, err = b.b.CancelRun(ctx, stranger, run, domain.Graceful, "svc_test")
	refuses(t, "a cancel", err, domain.NotFound)
	_, err = b.b.ResumeRun(ctx, stranger, run, last.ID, domain.NewID(domain.Decision))
	refuses(t, "a resume", err, domain.NotFound)
	_, err = b.b.SettleRun(ctx, stranger, SettleRequest{
		Run: run, Attempt: last.ID, Decision: domain.NewID(domain.Decision), Statement: domain.ProcessEnded, Reason: "a reason", SeenSeq: 1, Service: "svc_test",
	})
	refuses(t, "a settlement", err, domain.NotFound)
	err = b.b.Events(ctx, stranger, run, 0, true, func(store.Run, []store.Event) error { t.Error("events"); return nil })
	refuses(t, "the events", err, domain.NotFound)
	err = b.b.Output(ctx, stranger, OutputRequest{Run: run, Stream: "stdout", Follow: true}, func(Piece) error { t.Error("output"); return nil })
	refuses(t, "the output", err, domain.NotFound)
	_, _, err = b.b.Workspace(ctx, stranger, w)
	refuses(t, "the workspace", err, domain.NotFound)
	_, err = b.b.DestroyWorkspace(ctx, stranger, w, 0)
	refuses(t, "destroying the workspace", err, domain.NotFound)
	_, _, err = b.b.Hold(ctx, stranger, w, true, "a reason", "svc_test")
	refuses(t, "holding the workspace", err, domain.NotFound)
	err = b.b.files(ctx, stranger, w, auth.Caller{}, func(context.Context, backend.Files) (*events.FileChange, error) { t.Error("files"); return nil, nil })
	refuses(t, "the files", err, domain.NotFound)
	q := b.request(command(w, "true"))
	_, err = b.b.CreateRun(ctx, stranger, q)
	refuses(t, "a run with the decision of another tenant", err, domain.DecisionRequired)
	// Even a decision of its own opens nothing.
	for k, g := range b.desk.grants {
		if k.Ref == q.Decision {
			k.Tenant, g.Tenant = stranger, stranger
			b.desk.grants[k] = g
		}
	}
	_, err = b.b.CreateRun(ctx, stranger, q)
	refuses(t, "a run in the workspace of another tenant", err, domain.NotFound)
}

func TestAttach(t *testing.T) {
	b, a, c, _ := simple(t, nil)
	w := auth.Worker{Tenant: b.tenant, Name: "one", Kind: domain.Fake}
	second := plug(a)
	_, err := b.b.Attach(t.Context(), w, second, second.gone)
	refuses(t, "a second worker for one backend", err, domain.Conflict)
	id := b.backendID()
	c.cut()
	b.until("the backend is gone", func() bool { return b.b.connected(id) == nil })
	b.until("it is stored", func() bool {
		var state string
		err := b.db.Owner.QueryRow(t.Context(), "SELECT status||':'||connected FROM runtime.backends").Scan(&state)
		return err == nil && state == "unavailable:false"
	})
	if again, _ := b.attach("one", a); again != id {
		t.Errorf("the same name is now %s and was %s", again, id)
	}
	claims := auth.Worker{Tenant: b.tenant, Name: "local", Kind: domain.Local}
	isolated := plug(scripted(t, t.TempDir(), fake.Report(domain.VM)))
	_, err = b.b.Attach(t.Context(), claims, isolated, isolated.gone)
	refuses(t, "a local backend that claims isolation", err, domain.Invalid)
	broken := scripted(t, t.TempDir(), domain.CapabilityReport{})
	wire := plug(broken)
	_, err = b.b.Attach(t.Context(), auth.Worker{Tenant: b.tenant, Name: "empty", Kind: domain.Fake}, wire, wire.gone)
	refuses(t, "an empty report", err, domain.Invalid)

	// 4A-F03. A backend that is not quite well says so, and still takes work.
	a.SetHealth(domain.Health{State: domain.Degraded, ReasonCodes: []string{"test.slow"}})
	b.until("it is stored as degraded", func() bool {
		var state string
		err := b.db.Owner.QueryRow(t.Context(), "SELECT status||':'||connected FROM runtime.backends WHERE name='one'").Scan(&state)
		return err == nil && state == "degraded:true"
	})
	if _, err := b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest(id, domain.Trusted)); err != nil {
		t.Errorf("a workspace on a degraded backend: %v", err)
	}
	a.SetHealth(domain.Health{State: domain.Unavailable, ReasonCodes: []string{"test"}})
	_, err = b.b.CreateWorkspace(t.Context(), b.tenant, b.workspaceRequest(id, domain.Trusted))
	refuses(t, "a workspace on a backend that is not well", err, domain.BackendUnavailable)
}

// 4A-F16, with real processes.
func TestLocalRoot(t *testing.T) {
	b := newBench(t, nil)
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a, err := local.New(local.Config{Stage: "test", State: t.TempDir(), Roots: []string{root}, Path: []string{"/bin", "/usr/bin"}, Build: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	c := plug(a)
	t.Cleanup(c.cut)
	id, err := b.b.Attach(t.Context(), auth.Worker{Tenant: b.tenant, Name: "mac", Kind: domain.Local}, c, c.gone)
	if err != nil {
		t.Fatal(err)
	}
	create := func(authorization string) (store.Workspace, error) {
		q := b.workspaceRequest(id, domain.Trusted)
		q.Authorization = authorization
		hash, _ := q.Hash()
		q.Decision = b.decide(policy.CreateWorkspace, b.project, hash)
		return b.b.CreateWorkspace(t.Context(), b.tenant, q)
	}
	_, err = create("")
	refuses(t, "no permission", err, domain.LocalRootNotAuthorized)
	_, err = create(domain.NewID(domain.LocalAuthorization))
	refuses(t, "an unknown permission", err, domain.LocalRootNotAuthorized)
	allow := func(root string) (store.Authorization, error) {
		hash, err := RootHash(id, root)
		if err != nil {
			t.Fatal(err)
		}
		return b.b.AuthorizeRoot(t.Context(), b.tenant, id, root, b.decide(policy.AuthorizeRoot, id, hash))
	}
	for _, bad := range []string{"/", "relative", "/a/../b", "/a/", ""} {
		_, err = allow(bad)
		refuses(t, "the root "+strconv.Quote(bad), err, domain.Invalid)
	}
	permission, err := allow(root)
	if err != nil {
		t.Fatal(err)
	}
	if permission.Principal != b.person || permission.Root != root || permission.Created.IsZero() {
		t.Errorf("%+v", permission)
	}
	space, err := create(permission.ID)
	if err != nil {
		t.Fatal(err)
	}
	b.closes(b.run(space.ID, "/bin/echo", "real"), domain.Succeeded)
	person := b.person
	b.person = domain.NewID(domain.User)
	_, err = create(permission.ID)
	refuses(t, "the permission of somebody else", err, domain.LocalRootNotAuthorized)
	b.person = person
	if _, err := b.b.RevokeRoot(t.Context(), b.tenant, permission.ID, "svc_test"); err != nil {
		t.Fatal(err)
	}
	_, err = create(permission.ID)
	refuses(t, "a permission that was taken back", err, domain.LocalRootNotAuthorized)
	_, err = b.b.CreateRun(t.Context(), b.tenant, b.request(command(space.ID, "/bin/echo")))
	refuses(t, "a run after that", err, domain.LocalRootNotAuthorized)
	if r, err := b.b.DestroyWorkspace(t.Context(), b.tenant, space.ID, 0); err != nil || len(r.Failed) != 0 {
		t.Errorf("destroying it after that: %+v, %v", r, err)
	}

	// The permission is taken back while a workspace waits to be made, as after a crash of the broker.
	if permission, err = allow(root); err != nil {
		t.Fatal(err)
	}
	waiting := store.Workspace{
		ID: domain.NewID(domain.Workspace), Project: space.Project, Backend: space.Backend, Trust: space.Trust, IdleTTL: space.IdleTTL,
		Authorization: permission.ID, CreatedBy: space.CreatedBy, Key: newKey(), RequestHash: space.RequestHash,
		Correlation: space.Correlation, Traceparent: space.Traceparent,
	}
	err = b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
		if err := tx.AddWorkspace(t.Context(), &waiting); err != nil {
			return err
		}
		_, err := tx.RevokeAuthorization(t.Context(), permission.ID, "svc_test")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	b.until("the workspace is given up", func() bool {
		w, _, err := b.b.Workspace(t.Context(), b.tenant, waiting.ID)
		return err == nil && w.State != statemachine.WorkspaceRequested && w.State != statemachine.WorkspaceProvisioning
	})
	b.spaceIs(waiting.ID, statemachine.WorkspaceFailed)
	if _, err := os.Lstat(filepath.Join(root, waiting.ID)); !os.IsNotExist(err) {
		t.Errorf("it was made in the directory: %v", err)
	}
}

func TestFileEvents(t *testing.T) {
	b, _, _, w := simple(t, nil)
	by := auth.Caller{Service: domain.NewID(domain.Service)}
	hash := "sha256:" + "ab"
	err := b.b.files(t.Context(), b.tenant, w, by, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		_, err := f.Create(ctx, "a.txt", []byte("text"), false)
		return &events.FileChange{Path: "a.txt", Operation: "created", New: &hash}, err
	})
	if err != nil {
		t.Fatal(err)
	}
	var data []byte
	err = b.db.Owner.QueryRow(t.Context(), "SELECT event->'data' FROM runtime.outbox_events WHERE event->>'event_type'='workspace.file.changed'").Scan(&data)
	var change events.FileChange
	if err != nil || json.Unmarshal(data, &change) != nil || change.Workspace != w || change.ChangedBy != by.Service || change.Path != "a.txt" {
		t.Errorf("%s, %v", data, err)
	}
	err = b.b.files(t.Context(), b.tenant, w, by, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		_, err := f.Create(ctx, "a.txt", []byte("text"), false)
		return &events.FileChange{Path: "a.txt", Operation: "created"}, err
	})
	refuses(t, "a file that is there", err, domain.PathConflict)
	var n int
	if err := b.db.Owner.QueryRow(t.Context(), "SELECT count(*) FROM runtime.outbox_events WHERE event->>'event_type'='workspace.file.changed'").Scan(&n); err != nil || n != 1 {
		t.Errorf("%d events, %v", n, err)
	}
}

// 4A-N03: 10,000 events, read again from 100 places while they are written and afterwards.
func TestEventsFromAnywhere(t *testing.T) {
	lines := 10000
	if testing.Short() {
		lines = 500
	}
	b, _, _, w := simple(t, nil)
	run := b.run(w, fake.Chatty, strconv.Itoa(lines))
	read := func(from uint64) (first, last int64) {
		err := b.b.Events(t.Context(), b.tenant, run, from, true, func(_ store.Run, some []store.Event) error {
			for _, e := range some {
				if first == 0 {
					first = e.Seq
				} else if e.Seq != last+1 {
					t.Errorf("from %d: %d came after %d", from, e.Seq, last)
				}
				last = e.Seq
			}
			return nil
		})
		if err != nil {
			t.Error(err)
		}
		return first, last
	}
	var readers sync.WaitGroup
	began := time.Now()
	for range 4 {
		readers.Go(func() { read(rand.Uint64N(uint64(lines)) + 1) })
	}
	first, last := read(0)
	readers.Wait()
	total := b.look(run).LastSeq
	if first != 1 || last != total || total < int64(lines) {
		t.Fatalf("%d to %d of %d", first, last, total)
	}
	t.Logf("%d events stored and read live in %s", total, time.Since(began).Round(time.Millisecond))
	began = time.Now()
	for range 100 {
		from := rand.Uint64N(uint64(total)) + 1
		if first, last := read(from); first != int64(from) || last != total {
			t.Fatalf("from %d: %d to %d of %d", from, first, last, total)
		}
	}
	t.Logf("4A-N03: read again from 100 places in %s", time.Since(began).Round(time.Millisecond))
	b.closes(run, domain.Succeeded)
}

// 4A-N02: whatever happens in whatever order, the invariants hold, every run ends and no attempt is
// started twice. The seed of a failure repeats its choices, though not its timing.
func TestRandomLife(t *testing.T) {
	seeds, steps := 8, 60
	if testing.Short() {
		seeds = 2
	}
	for range seeds {
		seed := rand.Uint64()
		t.Run(strconv.FormatUint(seed, 10), func(t *testing.T) { randomLife(t, rand.New(rand.NewPCG(seed, 1)), steps) })
	}
}

func randomLife(t *testing.T, r *rand.Rand, steps int) {
	b := newBench(t, nil)
	dir := t.TempDir()
	report := fake.Report(domain.TrustedLocalNone)
	report.MaxConcurrentRuns = 4
	a := scripted(t, dir, report)
	id, c := b.attach("one", a)
	w := b.workspace(id)
	// A cut connection takes a moment to be gone.
	reattach := func() {
		c.cut()
		b.until("the old connection is gone", func() bool { return b.b.connected(id) == nil })
		_, c = b.attach("one", a)
	}
	programs := [][]string{{"true"}, {"false"}, {"nothing"}, {"echo", "x"}, {fake.Chatty, "30"}, {"sleep", "0.05"}, {"sleep", "30"}, {fake.Stubborn}, {fake.Forgets}}
	var runs []string
	// After a crash in a held workspace nobody has looked yet whether the process is gone.
	stop := func(run string, mode domain.CancelMode) {
		if _, err := b.b.CancelRun(t.Context(), b.tenant, run, mode, "svc_test"); err != nil && !domain.Is(err, domain.OutcomeUnknown) {
			t.Fatal(err)
		}
	}
	for range steps {
		switch n := r.IntN(100); {
		case n < 45 || len(runs) == 0:
			q := b.request(command(w, programs[r.IntN(len(programs))]...))
			run, err := b.b.CreateRun(t.Context(), b.tenant, q)
			if err != nil && !domain.Is(err, domain.WorkspaceNotReady) {
				t.Fatal(err)
			}
			if err == nil {
				runs = append(runs, run.ID)
			}
		case n < 65:
			stop(runs[r.IntN(len(runs))], []domain.CancelMode{domain.Graceful, domain.Terminate}[r.IntN(2)])
		case n < 75:
			run := b.look(runs[r.IntN(len(runs))])
			if _, err := b.resume(run.ID, run.Last.ID); err != nil && !domain.Is(err, domain.InvalidTransition) &&
				!domain.Is(err, domain.WorkspaceNotReady) && !domain.Is(err, domain.PreconditionFailed) && !domain.Is(err, domain.OutcomeUnknown) {
				t.Fatal(err)
			}
		case n < 82:
			reattach()
		case n < 86:
			c.loseStart.Store(true)
		case n < 90: // The worker crashes.
			once(t, a)
			c.cut()
			if err := a.Close(); err != nil {
				t.Fatal(err)
			}
			a = scripted(t, dir, report)
			reattach()
		case n < 93:
			b.b.Close()
			c.cut()
			b.start()
			_, c = b.attach("one", a)
		case n < 97:
			if err := b.hold(w, r.IntN(4) == 0); err != nil && !domain.Is(err, domain.InvalidTransition) {
				t.Fatal(err)
			}
		default:
			time.Sleep(time.Duration(r.IntN(30)) * time.Millisecond)
		}
		if c.broken() != nil {
			reattach()
		}
	}
	// Everything has to come to an end once the connection holds and nothing is held.
	c.loseStart.Store(false)
	reattach()
	t.Cleanup(func() {
		if !t.Failed() {
			return
		}
		for _, run := range runs {
			if s, _, err := b.b.Run(context.Background(), b.tenant, run); err == nil && s.State != statemachine.RunClosed {
				t.Logf("open: %v is %s since %s, attempt %s, stop %q", s.Spec.Command.Argv, s.State, time.Since(s.Since), s.Last.State, s.CancelMode)
			}
		}
	})
	b.until("everything has ended", func() bool {
		if err := b.hold(w, false); err != nil && !domain.Is(err, domain.InvalidTransition) {
			t.Fatal(err)
		}
		if c.broken() != nil {
			reattach()
		}
		open := 0
		for _, run := range runs {
			if s := b.look(run); s.State != statemachine.RunClosed {
				open++
				stop(run, domain.Terminate)
			}
		}
		if open > 0 {
			// Only a crash ends a process that the backend forgot.
			for _, run := range runs {
				if s := b.look(run); s.State == statemachine.RunStopping && s.Spec.Command.Argv[0] == fake.Forgets {
					once(t, a)
					c.cut()
					a.Close()
					a = scripted(t, dir, report)
					reattach()
					break
				}
			}
			time.Sleep(20 * time.Millisecond)
		}
		return open == 0
	})
	once(t, a)
	t.Logf("%d runs", len(runs))
}

// The counters of prompt 04 section 2.1: what was stored counts, what was rolled back does not, and
// the log has the numbers without a tenant or a run.
func TestCounters(t *testing.T) {
	var out lines
	b, _, _, w := simple(t, func(c *Config) {
		c.Count, c.Log = 20*time.Millisecond, slog.New(slog.NewJSONHandler(&out, nil))
	})
	b.closes(b.run(w, "true"), domain.Succeeded)
	run := b.run(w, fake.Stubborn)
	b.reaches(run, statemachine.RunRunning)
	b.cancel(run, domain.Graceful)
	b.cancel(run, domain.Terminate) // The same cancellation, only stronger.
	last := b.closes(run, domain.Killed).Last
	b.cancel(run, domain.Graceful) // Nothing is left to cancel.
	if _, err := b.resume(run, last.ID); err != nil {
		t.Fatal(err)
	}
	b.cancel(run, domain.Terminate)
	b.reaches(run, statemachine.RunClosed)

	want := map[store.Counter]int64{store.RunsAccepted: 2, store.RunsResumed: 1, store.RunsClosed: 3, store.Cancellations: 2}
	counts := b.b.Store.Counts()
	// A cancel before the dispatch leaves nothing to clean up.
	if n := counts[store.Cleanups]; n != 3 && n != 2 {
		t.Errorf("%d cleanups", n)
	}
	want[store.Cleanups] = counts[store.Cleanups]
	for c, n := range counts {
		if n != want[store.Counter(c)] {
			t.Errorf("%s is %d, expected %d", store.Counter(c), n, want[store.Counter(c)])
		}
	}

	undone := errors.New("undone")
	err := b.b.Store.In(t.Context(), b.tenant, func(tx *store.Tx) error {
		if err := tx.AddCleanup(t.Context(), domain.NewCleanupReport("run", run)); err != nil {
			t.Error(err)
		}
		return undone
	})
	if domain.CodeOf(err) != domain.DependencyUnavailable || b.b.Store.Counts() != counts {
		t.Errorf("a change that was rolled back is counted: %v", err)
	}

	b.until("the numbers are in the log", func() bool {
		return slices.ContainsFunc(out.all(), func(line string) bool {
			var e map[string]any
			if json.Unmarshal([]byte(line), &e) != nil || e["msg"] != "counters" || e["runs_closed"] != 3.0 {
				return false
			}
			if e["runs_accepted"] != 2.0 || e["cancellations"] != 2.0 || strings.Contains(line, run) || strings.Contains(line, b.tenant) {
				t.Errorf("%s", line)
			}
			return true
		})
	})
}

// lines keeps what is logged.
type lines struct {
	mu   sync.Mutex
	text strings.Builder
}

func (l *lines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.Write(p)
}

func (l *lines) all() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Split(l.text.String(), "\n")
}
