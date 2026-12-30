package broker

import (
	"context"
	"slices"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// SettleRequest is what a person states about an attempt whose outcome is unknown. SeenSeq and SeenReport
// are what the person knew: the last event of the run and the last report about its process, which is empty
// if there is none.
type SettleRequest struct {
	Run, Attempt, Decision string
	Statement              domain.Statement
	Reason                 string
	SeenSeq                uint64
	SeenReport             string
	// Service passes the statement on. It is not the person.
	Service string
}

// Hash is what a decision about this request is bound to. The words of the reason belong to it, since they
// are kept as the words of the person.
func (q SettleRequest) Hash() (string, error) {
	return policy.SettlementHash(q.Run, q.Attempt, q.Statement, q.Reason, q.SeenSeq, q.SeenReport)
}

// repeats says whether this request made the settlement.
func (q SettleRequest) repeats(s store.Settlement) bool {
	return s.Decision == q.Decision && s.Statement == q.Statement && s.Reason == q.Reason && s.SeenSeq == q.SeenSeq && s.SeenReport == q.SeenReport
}

// SettleRun closes a run whose outcome nobody can determine, on the word of a person (R23). The outcome
// stays unknown for good: the run is never shown as successful, stopped or finished. Its workspace can be
// used again after that, unless it is on hold.
//
// It needs a decision for exactly this statement, in which a person asked for this step. While a worker is
// connected it is asked first: if it still has the process, or knows how it ended, nothing is settled.
func (b *Broker) SettleRun(ctx context.Context, tenant string, q SettleRequest) (r store.Run, err error) {
	if err := checkReason(q.Reason); err != nil {
		return r, err
	}
	if r, _, err = b.Run(ctx, tenant, q.Run); err != nil {
		return r, err
	}
	again, err := b.settledBy(ctx, tenant, q)
	if err != nil {
		return r, err
	}
	if again {
		b.settled(tenant, r) // The first answer may have been lost before anybody was told.
		return r, nil
	}
	hash, err := q.Hash()
	if err != nil {
		return store.Run{}, err
	}
	grant, err := b.Policy.Verify(ctx, policy.Request{Ref: q.Decision, Tenant: tenant, Action: policy.SettleRun, Resource: q.Run, Hash: hash})
	if err != nil {
		return store.Run{}, err
	}
	if err := grant.OfPerson(); err != nil {
		return store.Run{}, err
	}
	if grant.Project != r.Project {
		return store.Run{}, domain.Errorf(domain.DecisionRequired, "the decision is about another project")
	}
	if err := settleable(r, q); err != nil {
		return store.Run{}, err
	}
	// A worker that comes or goes between the question and the closing is asked again.
	for moved := true; moved; {
		conn := b.connected(r.Backend)
		then, boot, err := b.ask(ctx, conn, r, q.Statement)
		if err != nil {
			return store.Run{}, err
		}
		moved = false
		err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
			if r, err = tx.Run(ctx, q.Run, true); err != nil {
				return err
			}
			// Somebody else may have settled it meanwhile, or the true result has come. Both lock this row.
			if s, err := tx.Settlement(ctx, q.Attempt); err == nil && q.repeats(s) {
				return nil
			} else if err != nil && !domain.Is(err, domain.NotFound) {
				return err
			}
			if err := settleable(r, q); err != nil {
				return err
			}
			if err := unchanged(ctx, tx, r, q); err != nil {
				return err
			}
			if b.connected(r.Backend) != conn {
				moved = true
				return nil
			}
			// The worker was asked and locks were waited for since the decision was checked.
			if over, err := tx.Passed(ctx, grant.Until); err != nil {
				return err
			} else if over {
				return domain.Errorf(domain.DecisionRequired, "the decision has expired")
			}
			if then == domain.SameRecords {
				// It was asked a moment ago. This comes before the settlement can be seen, so what a review
				// hears later counts more.
				conn.answered(q.Attempt, true)
			}
			if err := tx.Settle(ctx, &r, store.Settlement{
				Decision: q.Decision, Principal: grant.Principal, Mode: grant.Mode, Service: q.Service, Statement: q.Statement, Reason: q.Reason,
				SeenSeq: q.SeenSeq, SeenReport: q.SeenReport, Worker: then, WorkerBoot: boot,
			}); err != nil {
				return err
			}
			w, err := tx.Workspace(ctx, r.Workspace)
			if err != nil || w.State != statemachine.WorkspaceInUse {
				return err // On hold: that is for whoever holds it.
			}
			others, err := tx.OtherRuns(ctx, w.ID, r.ID)
			if err != nil || others > 0 {
				return err
			}
			return tx.MoveWorkspace(ctx, &w, "W6", "")
		})
		if err != nil {
			return store.Run{}, err
		}
	}
	b.settled(tenant, r)
	return r, nil
}

// settled tells everybody whom a settlement concerns.
func (b *Broker) settled(tenant string, r store.Run) {
	b.tell(r.ID)
	b.drive(tenant, r.ID) // Whoever still waits for its worker finds that it is closed.
	b.wakeAll()
	// A worker may have come while this was being stored, too late to be asked and too early to find it.
	b.review(b.connected(r.Backend))
}

// reviewed says whether a worker was asked on this connection about each settled attempt of a workspace that
// it has records of, and has no process of any of them, as far as it knows. Until then nothing may use the
// workspace. Of attempts with other records nobody can learn anything, so they hold up nobody.
//
// If the answer is no, the worker is asked. Whoever made the settlement may have left before that.
func (b *Broker) reviewed(ctx context.Context, tx *store.Tx, conn *connection, workspace string) (bool, error) {
	attempts, err := tx.SettledIn(ctx, workspace, conn.journal)
	if err != nil {
		return false, err
	}
	free := conn.allFree(attempts)
	if !free {
		b.review(conn)
	}
	return free, nil
}

// notReviewed is the answer to whoever cannot wait for that.
func notReviewed() error {
	return domain.Errorf(domain.WorkspaceNotReady, "a process of a settled run may still use the workspace, by what its worker has said until now")
}

func (b *Broker) settledBy(ctx context.Context, tenant string, q SettleRequest) (again bool, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		s, err := tx.Settlement(ctx, q.Attempt)
		if err == nil {
			again = q.repeats(s)
		}
		return err
	})
	if domain.Is(err, domain.NotFound) || domain.Is(err, domain.Invalid) {
		return false, nil
	}
	return again, err
}

// settleable says whether the state of a run leaves something to settle.
func settleable(r store.Run, q SettleRequest) error {
	if r.Last.ID != q.Attempt {
		return domain.Errorf(domain.PreconditionFailed, "this is not the newest attempt of the run")
	}
	if r.State != statemachine.RunUnknownOutcome {
		return domain.Errorf(domain.InvalidTransition, "only a run whose outcome is unknown can be settled")
	}
	return nil
}

// unchanged refuses if more is known now than when the person decided.
func unchanged(ctx context.Context, tx *store.Tx, r store.Run, q SettleRequest) error {
	report, err := tx.LastCleanup(ctx, domain.Run, r.ID)
	if err != nil && !domain.Is(err, domain.NotFound) {
		return err
	}
	if uint64(r.LastSeq) != q.SeenSeq || report.ID != q.SeenReport {
		return domain.Errorf(domain.PreconditionFailed, "more is known about the run since then, so a new decision is needed")
	}
	return nil
}

// ask finds out what a connected worker says about the attempt, and whether the statement fits that. Boot is
// the start of the machine that the worker reports.
func (b *Broker) ask(ctx context.Context, conn *connection, r store.Run, s domain.Statement) (then domain.WorkerThen, boot string, err error) {
	if conn == nil {
		return domain.WorkerAway, "", s.Valid()
	}
	if err := s.Fits(r.Last.Boot, conn.boot); err != nil {
		return "", "", err
	}
	if conn.journal != r.Last.Journal {
		return domain.OtherRecords, conn.boot, nil // It knows nothing about the past, whatever it says.
	}
	ctx, cancel := context.WithTimeout(ctx, callTime)
	defer cancel()
	status, err := conn.adapter.Attempt(ctx, r.ID, r.Last.ID)
	if err != nil {
		return "", "", domain.Errorf(domain.BackendUnavailable, "the worker is connected and gives no answer about this run. It can be settled when it answers or is gone").Because(err)
	}
	switch status.Phase {
	case domain.PhaseUnknown, domain.PhaseIndeterminate:
		return domain.SameRecords, conn.boot, nil
	case domain.PhasePrepared, domain.PhaseRunning:
		return "", "", domain.Errorf(domain.OutcomeUnknown, "the worker still has the process of this run, so the run can be stopped instead")
	case domain.PhaseFinished, domain.PhaseNotStarted:
		b.drive(r.Tenant, r.ID)
		return "", "", domain.Errorf(domain.InvalidTransition, "the worker knows how this run ended, so it closes by itself")
	}
	// A newer worker may say something that this broker cannot read. That is neither an end nor "unknown".
	return "", "", domain.Errorf(domain.BackendUnavailable, "the worker gives an answer about this run that cannot be read")
}

// review asks a worker about the runs that were settled without it. If a process is still there, the person
// was wrong: the workspace is put on hold, an event says so, and the process is ended.
func (b *Broker) review(conn *connection) {
	if conn == nil {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed {
		return
	}
	if _, busy := b.reviews[conn]; busy {
		b.reviews[conn] = true // It may have read the list before the newest settlement was in it.
		return
	}
	b.reviews[conn] = false
	// done ends the review, unless somebody asked for another look meanwhile.
	done := func(left int) bool {
		b.mu.Lock()
		defer b.mu.Unlock()
		again := b.reviews[conn]
		b.reviews[conn] = false
		if left > 0 || again {
			return false
		}
		delete(b.reviews, conn)
		return true
	}
	b.work.Go(func() {
		for failures := 0; !conn.ended(); {
			left, err := b.reviewOnce(conn)
			if err != nil {
				failures++
				b.Log.Warn("a review of settled runs failed and is tried again", "backend_id", conn.backend, "code", domain.CodeOf(err))
			} else if failures = 0; done(left) {
				return
			}
			if (err != nil || left > 0) && !b.wait(max(time.Second, backoff(failures)), conn.gone) {
				break
			}
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		delete(b.reviews, conn)
	})
}

// reviewOnce returns how many processes are still there that nobody should have. An error about one settlement
// does not keep the others from being looked at. Everything is tried again after an error.
func (b *Broker) reviewOnce(conn *connection) (left int, err error) {
	var todo []store.Settlement
	ctx, cancel := context.WithTimeout(b.ctx, callTime)
	defer cancel()
	if err := b.Store.In(ctx, conn.tenant, func(tx *store.Tx) (err error) {
		todo, err = tx.ToReview(ctx, conn.backend, conn.journal)
		return err
	}); err != nil {
		return 0, err
	}
	for _, s := range todo {
		if conn.ended() || b.ctx.Err() != nil {
			return left, away()
		}
		there, failed := b.reviewOf(conn, s)
		if there {
			left++
		}
		if failed != nil {
			err = failed
		}
	}
	return left, err
}

// reviewOf asks a worker about one settled attempt and does what follows. Each has a time of its own.
func (b *Broker) reviewOf(conn *connection, s store.Settlement) (there bool, err error) {
	ctx, cancel := context.WithTimeout(b.ctx, callTime)
	defer cancel()
	status, err := conn.adapter.Attempt(ctx, s.Run, s.Attempt)
	if err != nil {
		return false, err
	}
	answered := func(free bool) {
		if conn.answered(s.Attempt, free) {
			b.wakeAll()
		}
	}
	switch status.Phase {
	case domain.PhasePrepared, domain.PhaseRunning:
		answered(false)
		return true, b.contradict(conn, s)
	case domain.PhaseFinished, domain.PhaseNotStarted:
		answered(true)
		return false, b.cleanSettled(conn, s)
	case domain.PhaseUnknown, domain.PhaseIndeterminate:
		answered(true) // It knows no more than the person did. Its own look at a start is what is left.
		return false, nil
	}
	answered(false) // A process may still be there.
	return false, domain.Errorf(domain.BackendUnavailable, "the worker gives an answer that cannot be read")
}

// contradict stores that a process was still there before it ends the process, so that nobody misses it.
//
// The hold does not wait for the gate of the workspace, unlike one that a person asks for: whoever has it can
// take a minute, and the process would go on for that long. So a use of the files that has begun goes to its
// end, and nothing new begins. A removal waits for the answer of the worker, so it has not begun.
func (b *Broker) contradict(conn *connection, s store.Settlement) error {
	ctx, cancel := context.WithTimeout(b.ctx, callTime)
	defer cancel()
	var r store.Run
	token := uint64(0)
	if s.Contradicted == nil {
		b.Log.Warn("a process is still there although its run was settled", "run_id", s.Run, "attempt_id", s.Attempt)
	}
	err := b.Store.In(ctx, conn.tenant, func(tx *store.Tx) (err error) {
		if r, err = tx.Run(ctx, s.Run, true); err != nil {
			return err
		}
		attempts, err := tx.Attempts(ctx, s.Run)
		if err != nil {
			return err
		}
		if i := slices.IndexFunc(attempts, func(a store.Attempt) bool { return a.ID == s.Attempt }); i >= 0 {
			token = attempts[i].Token
		}
		return tx.Contradict(ctx, &r, s, "runtime")
	})
	if err != nil {
		return err
	}
	b.tell(s.Run)
	return conn.adapter.CancelRun(ctx, domain.CancelRequest{Run: s.Run, Attempt: s.Attempt, Token: token, Mode: domain.Terminate})
}

// cleanSettled stores that the process has ended, and lets the worker remove what the attempt left. What it
// says about the end changes nothing any more. A held workspace keeps everything until its release.
func (b *Broker) cleanSettled(conn *connection, s store.Settlement) error {
	ctx, cancel := context.WithTimeout(b.ctx, workspaceTime)
	defer cancel()
	var r store.Run
	held := false
	look := func(tx *store.Tx) (err error) {
		if r, err = tx.Run(ctx, s.Run, false); err != nil {
			return err
		}
		w, err := tx.Workspace(ctx, r.Workspace)
		held = w.State == statemachine.WorkspaceQuarantined
		return err
	}
	if err := b.Store.In(ctx, conn.tenant, look); err != nil {
		return err
	}
	gate := b.gate(r.Workspace)
	gate.RLock()
	defer gate.RUnlock()
	// Again behind the gate, where no hold can begin.
	if err := b.Store.In(ctx, conn.tenant, look); err != nil || held {
		return err
	}
	var report *domain.CleanupReport
	if r.State == statemachine.RunClosed && r.Last.ID == s.Attempt {
		done, err := conn.adapter.Cleanup(ctx, s.Run)
		if err != nil {
			return err
		}
		report = &done
	}
	return b.Store.In(ctx, conn.tenant, func(tx *store.Tx) error {
		if _, err := tx.Found(ctx, s.Attempt, "ended"); err != nil || report == nil {
			return err
		}
		return tx.AddCleanup(ctx, *report)
	})
}
