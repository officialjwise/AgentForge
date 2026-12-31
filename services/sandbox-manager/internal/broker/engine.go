package broker

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// drive makes sure that somebody goes on with a run, and that they look at it again.
func (b *Broker) drive(tenant, run string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return
	}
	wake := b.drivers[run]
	if wake == nil {
		wake = make(chan struct{}, 1)
		b.drivers[run] = wake
		d := &driver{b: b, tenant: tenant, run: run, wake: wake}
		b.work.Go(d.loop)
	}
	select {
	case wake <- struct{}{}:
	default:
	}
}

// driver goes on with one run until it is closed. It is the only one that talks to a backend about
// it. What others want, a stop for example, they store, and then they wake it.
type driver struct {
	b           *Broker
	tenant, run string
	wake        chan struct{}
	// conn is where the run was dispatched to by this driver. It is nil after a restart.
	conn *connection
	// sent is the stop that the backend has been told about.
	sent domain.CancelMode
	// losses counts how often the run was lost on the connection doubted while that held, so that a
	// broken backend is not asked in a loop. A new connection is asked at once.
	losses  int
	doubted *connection
	// looks counts how often a worker was asked in vain whether a process is left.
	looks int
	// missing is since when an accepted run finds its backend missing. It is not stored: after a restart
	// of the broker every worker has to come back first, so the time begins anew.
	missing time.Time
	// unheard is when the log last said that a worker does not give all its reports.
	unheard time.Time
}

func (d *driver) doubt(c *connection) {
	if c != d.doubted {
		d.doubted, d.losses = c, 0
	}
	d.losses++
}

func (d *driver) loop() {
	failures := 0
	for d.b.ctx.Err() == nil {
		changes := d.b.changes()
		closed, err := d.step()
		if err != nil && d.b.ctx.Err() == nil {
			failures++
			d.b.Log.Warn("a step of a run failed and is tried again", "run_id", d.run, "code", domain.CodeOf(err), "failures", failures)
			d.b.wait(backoff(failures), d.wake, changes)
			continue
		}
		failures = 0
		if closed && d.leave() {
			return
		}
	}
}

func backoff(n int) time.Duration { return min(100*time.Millisecond<<min(n, 10), 30*time.Second) }

// leave ends the driver unless somebody woke it in the meantime, for a resume for example.
func (d *driver) leave() bool {
	d.b.mu.Lock()
	defer d.b.mu.Unlock()
	select {
	case <-d.wake:
		return false
	default:
		delete(d.b.drivers, d.run)
		return true
	}
}

// change runs a transaction with the run locked, and tells the readers of its events.
func (d *driver) change(f func(ctx context.Context, tx *store.Tx, r *store.Run) error) (r store.Run, err error) {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	err = d.b.Store.In(ctx, d.tenant, func(tx *store.Tx) error {
		if r, err = tx.Run(ctx, d.run, true); err != nil {
			return err
		}
		return f(ctx, tx, &r)
	})
	if err == nil {
		d.b.tell(d.run)
	}
	return r, err
}

func (d *driver) look() (r store.Run, err error) {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	err = d.b.Store.In(ctx, d.tenant, func(tx *store.Tx) error {
		r, err = tx.Run(ctx, d.run, false)
		return err
	})
	return r, err
}

func (d *driver) move(rule string, o store.Outcome) error {
	_, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error { return tx.Move(ctx, r, rule, o) })
	return err
}

// step does what the state of the run asks for. It returns true when nothing is left to do.
func (d *driver) step() (closed bool, err error) {
	r, err := d.look()
	if err != nil {
		return false, err
	}
	if r.State != statemachine.RunAccepted {
		d.missing = time.Time{}
	}
	switch r.State {
	case statemachine.RunAccepted:
		return false, d.dispatch(r)
	case statemachine.RunProvisioning, statemachine.RunReady, statemachine.RunRunning, statemachine.RunStopping:
		if d.conn == nil || d.conn.ended() {
			return false, d.lose()
		}
		return false, d.follow(r)
	case statemachine.RunLost, statemachine.RunReconciling:
		return false, d.reconcile(r)
	case statemachine.RunExited, statemachine.RunFailed:
		d.b.wakeAll() // Its place is free.
		return false, d.move("R15", store.Outcome{})
	case statemachine.RunUnknownOutcome, statemachine.RunCleaningUp:
		return false, d.cleanUp(r)
	}
	return true, nil
}

// errWait is a run that waits for a place, or until it is known what became of another one in its
// workspace, or until a worker was asked about those that a person has settled there.
var errWait = errors.New("not yet")

// dispatch gives an accepted run to its backend (R2), or finds that this is not possible (R3).
func (d *driver) dispatch(r store.Run) error {
	changes := d.b.changes()
	conn, err := d.b.usable(d.b.ctx, r.Backend)
	if err == nil {
		d.missing = time.Time{}
	} else {
		if d.missing.IsZero() {
			d.missing = time.Now()
		}
		if left := time.Until(d.missing.Add(d.b.Patience)); left > 0 {
			d.b.wait(min(left, time.Second), d.wake, changes)
			return nil
		}
	}
	var request domain.StartRequest
	r, err = d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
		if r.State != statemachine.RunAccepted {
			return nil // Cancelled in the meantime.
		}
		no := func(code domain.Code) error { return tx.Move(ctx, r, "R3", store.Outcome{Reason: code}) }
		if conn == nil {
			return no(domain.BackendUnavailable)
		}
		// Here for a run that goes on waiting. For one that starts, the look after the locks counts.
		if over, err := tx.Over(ctx, r.Last.ID); err != nil {
			return err
		} else if over {
			return no(domain.DecisionRequired)
		}
		w, err := tx.Workspace(ctx, r.Workspace)
		if err != nil {
			return err
		}
		if err := ready(ctx, tx, w); err != nil {
			return no(domain.CodeOf(err))
		}
		// A process of a run that was settled wrongly may still be there. The worker is asked first.
		if free, err := d.b.reviewed(ctx, tx, conn, w.ID); err != nil {
			return err
		} else if !free {
			return errWait
		}
		if asked, err := tx.RunsIn(ctx, w.ID, statemachine.RunLost, statemachine.RunReconciling); err != nil {
			return err
		} else if asked > 0 {
			return errWait
		}
		target, err := tx.Backend(ctx, r.Backend, false)
		if err != nil {
			return err
		}
		if err := target.Report.Satisfies(r.Spec); err != nil {
			return no(domain.CodeOf(err))
		}
		free, err := tx.Room(ctx, target, d.b.PerTenant)
		if err != nil {
			return err
		}
		if !free {
			return errWait
		}
		// The transaction may have waited for its locks. Now it holds all of them, so nothing but the
		// start itself comes after this look.
		if over, err := tx.Over(ctx, r.Last.ID); err != nil {
			return err
		} else if over {
			return no(domain.DecisionRequired)
		}
		var input []byte
		if r.Spec.Command.Input != nil {
			if input, err = tx.Input(ctx, r.ID); domain.Is(err, domain.NotFound) {
				return no(domain.Internal) // This should not happen, and trying again would not bring it back.
			} else if err != nil {
				return err
			}
		}
		r.Last.Journal, r.Last.Boot = conn.journal, conn.boot
		if err := tx.Move(ctx, r, "R2", store.Outcome{}); err != nil {
			return err
		}
		if w.State != statemachine.WorkspaceInUse {
			if err := tx.MoveWorkspace(ctx, &w, "W5", ""); err != nil {
				return err
			}
		}
		request = domain.StartRequest{
			Tenant: r.Tenant, Run: r.ID, Attempt: r.Last.ID, Previous: r.Last.Parent, Token: r.Last.Token, Spec: r.Spec, SpecHash: r.SpecHash,
			Input: input,
		}
		return nil
	})
	if errors.Is(err, errWait) {
		d.b.wait(time.Second, d.wake, changes)
		return nil
	}
	if err != nil || request.Run == "" {
		return err
	}
	// The dispatch is stored. From here on the backend may have the run, whatever happens to us.
	d.conn, d.sent = conn, ""
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	if request.Previous == "" {
		_, err = conn.adapter.StartRun(ctx, request)
	} else {
		_, err = conn.adapter.ResumeRun(ctx, request)
	}
	switch {
	case err == nil || d.b.ctx.Err() != nil:
		return nil
	case unclear(err):
		return d.lose()
	}
	return d.refused(domain.CodeOf(err))
}

// ready says whether a run may start in a workspace and files may be used.
func ready(ctx context.Context, tx *store.Tx, w store.Workspace) error {
	if !w.State.Usable() {
		return domain.Errorf(domain.WorkspaceNotReady, "the workspace is %s", w.State)
	}
	if w.Authorization != "" {
		a, err := tx.Authorization(ctx, w.Authorization)
		if err != nil {
			return err
		}
		if a.Revoked != nil {
			return domain.Errorf(domain.LocalRootNotAuthorized, "the permission to use this directory was revoked")
		}
	}
	// Asked every time, since a hold and its release change the state of the workspace.
	unknown, err := tx.RunsIn(ctx, w.ID, statemachine.RunUnknownOutcome)
	if err == nil && unknown > 0 {
		err = domain.Errorf(domain.WorkspaceNotReady, "a process of a run whose outcome is unknown may still use the workspace")
	}
	return err
}

// refused ends an attempt that never started (R5, or R9 if a stop was asked for).
func (d *driver) refused(code domain.Code) error {
	_, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error { return notStarted(ctx, tx, r, code) })
	return err
}

func notStarted(ctx context.Context, tx *store.Tx, r *store.Run, code domain.Code) error {
	if r.State == statemachine.RunStopping {
		return tx.Move(ctx, r, "R9", store.Outcome{Result: domain.Cancelled})
	}
	if code == "" {
		code = domain.Internal
	}
	return tx.Move(ctx, r, "R5", store.Outcome{Reason: code})
}

// lose records that nobody knows what the run does now (R10).
func (d *driver) lose() error {
	if d.conn != nil {
		d.doubt(d.conn)
	}
	d.conn, d.sent = nil, ""
	_, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
		if !statemachine.Run.Allows("R10", r.State) {
			return nil
		}
		return tx.Move(ctx, r, "R10", store.Outcome{})
	})
	return err
}

// follow stores what the backend reports until the attempt ends or the connection does.
func (d *driver) follow(r store.Run) error {
	ctx, cancel := context.WithCancel(d.b.ctx)
	defer cancel()
	attempt := r.Last.ID
	reports, err := d.conn.adapter.Events(ctx, r.ID, attempt, r.Last.Source+1)
	if err != nil {
		return d.lose()
	}
	for {
		if err := d.pass(r); err != nil {
			return d.lose()
		}
		select {
		case <-d.b.ctx.Done():
			return nil
		case <-d.wake:
			if r, err = d.look(); err != nil {
				return err
			}
		case e, open := <-reports:
			if !open {
				if d.b.ctx.Err() != nil {
					return nil
				}
				return d.lose()
			}
			r, err = d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
				return apply(ctx, tx, r, attempt, e, false)
			})
			if err != nil {
				if unclear(err) || domain.Is(err, domain.PreconditionFailed) {
					return err // The database. The event is read again.
				}
				d.b.Log.Error("a backend reported something impossible", "run_id", d.run, "kind", e.Kind, "source_seq", e.Source)
				return d.lose()
			}
			if e.Kind.Last() {
				return nil
			}
		}
	}
}

// pass tells the backend about a stop that is stored.
func (d *driver) pass(r store.Run) error {
	if r.CancelMode == "" || r.CancelMode == d.sent {
		return nil
	}
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	err := d.conn.adapter.CancelRun(ctx, domain.CancelRequest{Run: r.ID, Attempt: r.Last.ID, Token: r.Last.Token, Mode: r.CancelMode})
	if err == nil {
		d.sent = r.CancelMode
	}
	return err
}

// apply stores one report and what follows from it. Each is stored once: a repeated one is skipped,
// and one with a gap before it is refused. A report about another attempt than the newest is skipped too:
// only a settlement can have closed that one while its worker was asked. InTime says whether a result can
// still replace an unknown outcome.
func apply(ctx context.Context, tx *store.Tx, r *store.Run, attempt string, e domain.AttemptEvent, inTime bool) error {
	if r.State == statemachine.RunClosed || r.Last.ID != attempt {
		// Settled while the worker was being asked, and perhaps resumed since. Nothing changes that any more.
		return nil
	}
	if e.Source <= r.Last.Source {
		return nil
	}
	if e.Source != r.Last.Source+1 {
		return domain.Errorf(domain.Conflict, "report %d came after %d", e.Source, r.Last.Source)
	}
	r.Last.Source = e.Source
	o := store.Outcome{At: e.OccurredAt}
	move := func(rule string) error { return tx.Move(ctx, r, rule, o) }
	switch e.Kind {
	case domain.Prepared:
		if r.State == statemachine.RunProvisioning {
			return move("R4")
		}
	case domain.ProcessStarted:
		r.Last.Started = &e.OccurredAt
		data := events.Started{Run: r.ID, Attempt: r.Last.ID, Process: e.Process, PID: e.PID, BootID: events.Text(e.BootID), Program: e.Program}
		if err := tx.Record(ctx, r, e.OccurredAt, data); err != nil {
			return err
		}
		if r.State == statemachine.RunReady {
			return move("R6")
		}
		if r.Last.State == statemachine.AttemptDispatched {
			// A stop was asked for before the process was there.
			return tx.SetAttempt(ctx, r, statemachine.AttemptStarted, o)
		}
	case domain.OutputRecorded:
		if err := tx.Record(ctx, r, e.OccurredAt, events.Output{
			Run: r.ID, Attempt: r.Last.ID, Process: e.Process, Stream: e.Stream, Offset: e.Offset, Length: e.Length,
			Artifact: e.Artifact, Truncated: e.Truncated,
		}); err != nil {
			return err
		}
		if e.Artifact != nil {
			if err := tx.AddArtifact(ctx, r, "output."+e.Stream, *e.Artifact); err != nil {
				return err
			}
		}
	case domain.ArtifactCreated:
		if err := tx.AddArtifact(ctx, r, e.Artifacts, *e.Artifact); err != nil {
			return err
		}
		if err := tx.Record(ctx, r, e.OccurredAt, events.Artifact{Run: r.ID, Attempt: r.Last.ID, Artifact: *e.Artifact, Kind: e.Artifacts}); err != nil {
			return err
		}
	case domain.Stopping:
		if statemachine.Run.Allows("R7", r.State) {
			return move("R7")
		}
	case domain.ProcessExited:
		if e.Recovered && r.State == statemachine.RunReconciling {
			// Nobody followed the process to its end, so the outcome was unknown, and the history says so.
			if err := tx.Move(ctx, r, "R14", store.Outcome{Reason: domain.OutcomeUnknown}); err != nil {
				return err
			}
		}
		unknown := r.State == statemachine.RunUnknownOutcome
		data := events.Exited{
			Run: r.ID, Attempt: r.Last.ID, Process: e.Process, Exit: events.NewExit(*e.Exit), Recovered: e.Recovered || unknown,
		}
		if err := tx.Record(ctx, r, e.OccurredAt, data); err != nil {
			return err
		}
		if unknown && !inTime {
			break // Too late: it is noted, and the outcome stays unknown.
		}
		o.Recovered = data.Recovered
		return exited(ctx, tx, r, o, *e.Exit)
	case domain.NotStarted:
		if e.Cancelled && r.State != statemachine.RunStopping {
			if err := move("R7"); err != nil {
				return err
			}
		}
		return notStarted(ctx, tx, r, e.ReasonCode)
	default:
		return domain.Errorf(domain.Invalid, "a report of an unknown kind")
	}
	return tx.SetAttempt(ctx, r, r.Last.State, o)
}

func exited(ctx context.Context, tx *store.Tx, r *store.Run, o store.Outcome, exit domain.Exit) error {
	o.Exit, o.Result = &exit, exit.Result()
	switch r.State {
	case statemachine.RunReconciling:
		return tx.Move(ctx, r, "R12", o)
	case statemachine.RunUnknownOutcome:
		return tx.Move(ctx, r, "R22", o)
	case statemachine.RunStopping:
		return tx.Move(ctx, r, "R9", o)
	case statemachine.RunRunning:
		if o.Result == domain.Succeeded || o.Result == domain.Failed {
			return tx.Move(ctx, r, "R8", o)
		}
		// The backend stopped it and did not say so before.
		if err := tx.Move(ctx, r, "R7", store.Outcome{At: o.At}); err != nil {
			return err
		}
		return tx.Move(ctx, r, "R9", o)
	}
	return domain.Errorf(domain.InvalidTransition, "a process ended that was never reported as started")
}

// inTime says whether the result of a run whose outcome is unknown can still be shown: it has to come
// from the worker that had the run, with the same journal, and that worker has to be back within the
// bound. Then it has the same time once more for its answer. After that the outcome stays unknown for good.
func (d *driver) inTime(conn *connection, r *store.Run) bool {
	if conn.backend != r.Backend || conn.journal != r.Last.Journal || r.Last.Lost == nil {
		return false
	}
	back := conn.since
	if back.Before(*r.Last.Lost) {
		back = *r.Last.Lost // Its connection held all the time.
	}
	return back.Sub(*r.Last.Lost) <= d.b.Reconcile && time.Since(back) <= d.b.Reconcile
}

// reconcile asks the worker what became of a lost run (R11 to R14, R19 to R21).
func (d *driver) reconcile(r store.Run) error {
	left := time.Until(r.Since.Add(d.b.Reconcile))
	changes := d.b.changes()
	conn := d.b.connected(r.Backend)
	if conn == nil && left > 0 {
		d.b.wait(min(left, time.Second), changes)
		return nil
	}
	if conn != nil && conn == d.doubted && d.losses > 1 {
		d.b.wait(backoff(d.losses), changes)
		if conn.ended() || d.b.ctx.Err() != nil {
			return nil
		}
	}
	if r.State == statemachine.RunLost {
		if err := d.move("R11", store.Outcome{}); err != nil {
			return err
		}
		left = d.b.Reconcile // A worker that is back has the whole time to answer.
	}
	if conn == nil || conn.journal != r.Last.Journal {
		return d.unknown() // Another journal knows nothing about the past, whatever its worker says.
	}
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	status, err := conn.adapter.Attempt(ctx, r.ID, r.Last.ID)
	if err != nil {
		if conn.ended() || d.b.ctx.Err() != nil {
			return nil // It stays in reconciliation, and the next worker is asked.
		}
		if left <= 0 {
			return d.unknown() // It is there and cannot say.
		}
		return err
	}
	resume := func(rule string) error {
		_, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
			// Decided here, since a stop may have been asked for while the worker was asked.
			if rule == "R13" && r.CancelMode != "" {
				rule = "R20"
			}
			if err := tx.Move(ctx, r, rule, store.Outcome{}); err != nil {
				return err
			}
			if rule == "R21" && r.CancelMode != "" {
				return tx.Move(ctx, r, "R7", store.Outcome{})
			}
			return nil
		})
		if err == nil {
			d.conn, d.sent = conn, ""
		}
		return err
	}
	switch status.Phase {
	case domain.PhasePrepared, domain.PhaseNotStarted:
		// What came of it is among the reports that are read next.
		return resume("R21")
	case domain.PhaseRunning:
		return resume("R13") // Or R20.
	case domain.PhaseFinished:
		d.doubt(conn) // If the reports do not come to their end now, the next try waits.
		if _, err := d.replay(conn, r); err != nil || left > 0 {
			return err
		}
		return d.unknown() // Unless the reports have ended it.
	case domain.PhaseUnknown:
		return d.move("R19", store.Outcome{Reason: domain.BackendUnavailable})
	}
	if _, err := d.replay(conn, r); err != nil {
		return err
	}
	return d.unknown()
}

// unknown gives up asking what became of a run (R14). It stays in this state until the worker that had it
// says that no process is left, and nobody uses its workspace meanwhile.
func (d *driver) unknown() error {
	d.b.Log.Warn("the outcome of a run is unknown, and it needs attention", "run_id", d.run)
	_, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
		if r.State != statemachine.RunReconciling {
			return nil
		}
		return tx.Move(ctx, r, "R14", store.Outcome{Reason: domain.OutcomeUnknown})
	})
	if err == nil {
		d.b.wakeAll() // Its place is free. The limits count what the broker follows.
	}
	return err
}

// replay stores the reports that were missed. The last one ends the run (R12, R22). It can break off before that,
// without an error: the worker refuses, or its time is over. Whoever needs all of them compares the numbers. It
// also stops at a report that is impossible and says so, since reading on would not help.
func (d *driver) replay(conn *connection, r store.Run) (impossible bool, err error) {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	attempt := r.Last.ID
	reports, err := conn.adapter.Events(ctx, r.ID, attempt, r.Last.Source+1)
	if err != nil {
		return false, nil // Nothing to read. The state decides what follows.
	}
	for e := range reports {
		if _, err := d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
			return apply(ctx, tx, r, attempt, e, d.inTime(conn, r))
		}); err != nil {
			if unclear(err) || domain.Is(err, domain.PreconditionFailed) {
				return false, err // The database. The report is read again.
			}
			d.b.Log.Error("a backend reported something impossible", "run_id", d.run, "kind", e.Kind, "source_seq", e.Source)
			return true, nil
		}
		if e.Kind.Last() {
			break
		}
	}
	return false, nil
}

// stopLeft passes a stop on to a worker that is there again after the outcome of the run was called
// unknown. The process may still run, and the broker does not follow it any more.
func (d *driver) stopLeft(conn *connection, r store.Run) error {
	if r.State != statemachine.RunUnknownOutcome {
		return nil
	}
	if conn != d.conn {
		d.conn, d.sent, d.looks, d.unheard = conn, "", 0, time.Time{} // What was wrong before says nothing now.
	}
	if r.CancelMode == "" || r.CancelMode == d.sent {
		return nil
	}
	d.looks = 0 // It may end soon.
	err := d.pass(r)
	if err == nil || unclear(err) {
		return err
	}
	// It cannot. What is noted below says so, and the next stop is refused.
	d.sent = r.CancelMode
	d.b.Log.Warn("the worker cannot stop what a run left", "run_id", d.run, "code", domain.CodeOf(err))
	return nil
}

// heard is what a worker said about a run with an unknown outcome.
type heard int

const (
	// heardAll means that nothing more can be learned from its reports.
	heardAll heard = iota
	// heardAlive means that the process had not ended when the worker was asked.
	heardAlive
	// heardPart means that the process has ended and that the worker has reports that are not stored yet.
	heardPart
	// heardNothing means that the answer makes no sense to this broker, for example because the worker is newer.
	heardNothing
)

// unheardEvery is how often the log says that reports are missing. The worker is asked more often.
const unheardEvery = 10 * time.Minute

// hear asks a worker that is back whether the process of a run with an unknown outcome has ended, and
// stores what it has to say. Whether that still is the outcome of the run is decided there. Only after
// heardAll may anything be removed, since the reports go with it.
func (d *driver) hear(conn *connection, r store.Run) (now store.Run, what heard, err error) {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	status, err := conn.adapter.Attempt(ctx, r.ID, r.Last.ID)
	if err != nil {
		return r, heardPart, err
	}
	switch status.Phase {
	case domain.PhasePrepared, domain.PhaseRunning:
		return r, heardAlive, nil
	case domain.PhaseFinished, domain.PhaseIndeterminate:
	case domain.PhaseNotStarted, domain.PhaseUnknown:
		return r, heardAll, nil // No program ran, or these records do not know the attempt.
	default:
		d.warn("a worker gave an answer about a run that the broker does not know", r, status)
		return r, heardNothing, nil
	}
	if status.LastSource <= r.Last.Source {
		return r, heardAll, nil
	}
	impossible, err := d.replay(conn, r)
	if err != nil {
		return r, heardPart, err
	}
	if now, err = d.look(); err != nil {
		return r, heardPart, err
	}
	if now.State != statemachine.RunUnknownOutcome || now.Last.ID != r.Last.ID {
		return now, heardAll, nil // Closed by its reports, or by a person meanwhile. Then the rest was skipped.
	}
	if !impossible && now.Last.Source < status.LastSource {
		if now.Last.Source > r.Last.Source {
			d.looks = 0 // It goes on, so the next try comes soon.
		}
		d.warn("a worker does not give all its reports about a run, so nothing of it is removed", now, status)
		return now, heardPart, nil
	}
	return now, heardAll, nil
}

// warn says why a run stays unknown although its worker is there: at once, and then seldom.
func (d *driver) warn(what string, r store.Run, status domain.AttemptStatus) {
	if time.Since(d.unheard) < unheardEvery {
		return
	}
	d.unheard = time.Now()
	d.b.Log.Warn(what, "run_id", d.run, "phase", status.Phase, "stored_reports", r.Last.Source, "reports_of_worker", status.LastSource)
}

// cleanUp lets the backend remove what the attempts left, and closes the run (R16). A run whose outcome
// is unknown stays as it is until its worker finds no process of it any more (R15).
func (d *driver) cleanUp(r store.Run) error {
	changes := d.b.changes()
	var conn *connection
	if r.Last.Journal != "" {
		if conn = d.b.connected(r.Backend); conn == nil {
			d.rest(r, changes)
			return nil
		}
		// Before anybody looks for a hold: that keeps files, and is no reason to let a process go on.
		if err := d.stopLeft(conn, r); err != nil {
			if conn.ended() {
				return nil
			}
			return err
		}
		if r.State == statemachine.RunUnknownOutcome && conn.journal == r.Last.Journal {
			var what heard
			var err error
			attempt := r.Last.ID
			if r, what, err = d.hear(conn, r); err != nil || r.State != statemachine.RunUnknownOutcome || r.Last.ID != attempt {
				if conn.ended() {
					return nil
				}
				return err
			}
			if what != heardAll {
				// No cleanup now. It would remove what was not read yet. A process that is still there could end
				// before the cleanup, so that goes for its result as well.
				report := domain.NewCleanupReport("run", r.ID)
				switch what {
				case heardAlive:
					report = processLeft(r, stillRuns)
				case heardNothing:
					report = processLeft(r, mayStillRun)
				}
				if err := d.note(report); err != nil {
					return err
				}
				d.rest(r, changes)
				return nil
			}
		}
	}
	closed, err := d.remove(conn, r)
	if err == nil && !closed {
		d.rest(r, changes)
	}
	return err
}

// rest waits before the next look at what is left of a run. One whose outcome is unknown can stay for
// ever, so the pauses grow.
func (d *driver) rest(r store.Run, changes <-chan struct{}) {
	pause := time.Second
	if r.State == statemachine.RunUnknownOutcome {
		d.looks++
		pause = backoff(d.looks)
	}
	d.b.wait(pause, d.wake, changes)
}

// remove does the cleanup, or returns false if it has to wait. Without a connection there is nothing
// to remove.
func (d *driver) remove(conn *connection, r store.Run) (closed bool, err error) {
	// Until the run is closed: a hold that is accepted keeps what is there, so it cannot be accepted
	// while something is being removed.
	gate := d.b.gate(r.Workspace)
	gate.RLock()
	defer gate.RUnlock()
	var report *domain.CleanupReport
	if conn != nil {
		held := false
		err := d.b.Store.In(d.b.ctx, d.tenant, func(tx *store.Tx) error {
			w, err := tx.Workspace(d.b.ctx, r.Workspace)
			held = w.State == statemachine.WorkspaceQuarantined
			return err
		})
		if err != nil {
			return false, err
		}
		unknown := r.State == statemachine.RunUnknownOutcome
		if held {
			// What a held workspace had to do with is kept as well, until it is released.
			if unknown {
				return false, d.onHold(conn, r)
			}
			return false, nil
		}
		ctx, cancel := context.WithTimeout(d.b.ctx, workspaceTime)
		defer cancel()
		done, err := conn.adapter.Cleanup(ctx, r.ID)
		switch {
		case err == nil:
		case conn.ended():
			return false, nil
		case domain.Is(err, domain.Conflict) && unknown:
			// Its process still runs. It ends by itself, at its time limit or by a stop.
			return false, d.note(processLeft(r, stillRuns))
		default:
			return false, err
		}
		if unknown && conn.journal != r.Last.Journal {
			// This worker does not know the attempt, so its report cannot speak of a process.
			done.Retained = append(done.Retained, processLeft(r, mayStillRun).Retained...)
		}
		if unknown && leavesProcess(done) {
			return false, d.note(done)
		}
		report = &done
	}
	attempt := r.Last.ID
	_, err = d.change(func(ctx context.Context, tx *store.Tx, r *store.Run) error {
		if r.State == statemachine.RunClosed || r.Last.ID != attempt {
			return nil // Settled while the worker was cleaning up, and perhaps resumed since.
		}
		if r.State == statemachine.RunUnknownOutcome {
			if err := tx.Move(ctx, r, "R15", store.Outcome{}); err != nil {
				return err
			}
		}
		if err := tx.Closed(ctx, r, report); err != nil {
			return err
		}
		w, err := tx.Workspace(ctx, r.Workspace)
		if err != nil || w.State != statemachine.WorkspaceInUse {
			return err
		}
		others, err := tx.OtherRuns(ctx, w.ID, r.ID)
		if err != nil || others > 0 {
			return err
		}
		return tx.MoveWorkspace(ctx, &w, "W6", "")
	})
	return err == nil, err
}

const (
	// mayStillRun is a process that nobody can reach or look at.
	mayStillRun = "may_still_run"
	// stillRuns is one that its worker holds and can stop.
	stillRuns = "still_runs"
)

func processLeft(r store.Run, reason string) domain.CleanupReport {
	report := domain.NewCleanupReport("run", r.ID)
	report.Retained = append(report.Retained, domain.CleanupItem{Kind: "process", Ref: r.Last.ID, Reason: reason})
	return report
}

func leavesProcess(r domain.CleanupReport) bool {
	return slices.ContainsFunc(r.Retained, func(i domain.CleanupItem) bool { return i.Kind == "process" && i.Reason == mayStillRun })
}

// onHold notes whether a stop can reach the process of a run in a held workspace. To look for the process
// itself would remove files, so that waits for the release.
func (d *driver) onHold(conn *connection, r store.Run) error {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	status, err := conn.adapter.Attempt(ctx, r.ID, r.Last.ID)
	if err != nil {
		if conn.ended() {
			return nil
		}
		return err
	}
	switch status.Phase {
	case domain.PhasePrepared, domain.PhaseRunning:
		return d.note(processLeft(r, stillRuns))
	case domain.PhaseFinished, domain.PhaseNotStarted:
		return d.note(domain.NewCleanupReport("run", r.ID)) // Nothing is left, and nothing was removed.
	}
	return d.note(processLeft(r, mayStillRun))
}

// note stores what is known about the process of a run whose outcome is unknown, if that is news.
func (d *driver) note(report domain.CleanupReport) error {
	ctx, cancel := context.WithTimeout(d.b.ctx, callTime)
	defer cancel()
	news := false
	err := d.b.Store.In(ctx, d.tenant, func(tx *store.Tx) error {
		last, err := tx.LastCleanup(ctx, domain.Run, d.run)
		if err != nil && !domain.Is(err, domain.NotFound) {
			return err
		}
		if news = err != nil || !slices.Equal(last.Retained, report.Retained); !news {
			return nil
		}
		return tx.AddCleanup(ctx, report)
	})
	if err == nil && news && leavesProcess(report) {
		d.b.Log.Warn("a process may still run and its worker cannot reach it", "run_id", d.run)
	}
	return err
}
