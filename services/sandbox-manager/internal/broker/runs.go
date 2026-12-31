package broker

import (
	"context"
	"errors"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// RunRequest asks for a run.
type RunRequest struct {
	Origin
	Key, Decision string
	Spec          domain.RunSpec
	Input         []byte // What Spec names.
}

// CreateRun accepts a run, or returns the one that this key made (4A-F04, 4A-F05). It does not wait
// for the run to start.
func (b *Broker) CreateRun(ctx context.Context, tenant string, q RunRequest) (r store.Run, err error) {
	if err := checkKey(q.Key); err != nil {
		return r, err
	}
	spec, err := q.Spec.Normalize()
	if err != nil {
		return r, err
	}
	if err := spec.Command.CheckInput(q.Input); err != nil {
		return r, err
	}
	hash, err := spec.Hash()
	if err != nil {
		return r, err
	}
	if r, err := b.sameRun(ctx, tenant, q.Key, hash); !domain.Is(err, domain.NotFound) {
		return r, err
	}
	grant, err := b.Policy.Verify(ctx, policy.Request{
		Ref: q.Decision, Tenant: tenant, Action: policy.StartRun, Resource: spec.WorkspaceID, Hash: hash,
	})
	if err != nil {
		return r, err
	}
	if err := errors.Join(spec.Command.Startable(), grant.ForCommand(spec.Command)); err != nil {
		return r, err
	}
	mine := false
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		w, err := tx.Workspace(ctx, spec.WorkspaceID)
		if err != nil {
			return err
		}
		if w.Project != grant.Project {
			return domain.Errorf(domain.DecisionRequired, "the decision is about another project")
		}
		t, err := tx.Backend(ctx, w.Backend, false)
		if err != nil {
			return err
		}
		if err := t.Report.Satisfies(spec); err != nil {
			return err
		}
		if spec.Trust != w.Trust {
			// An untrusted run could leave something behind for a trusted one, and the other way round
			// a trusted run would execute what an untrusted one wrote.
			return domain.Errorf(domain.Invalid, "a run has the trust of its workspace, which is %s", w.Trust)
		}
		if err := ready(ctx, tx, w); err != nil {
			return err
		}
		r = store.Run{
			ID: domain.NewID(domain.Run), Tenant: tenant, Project: grant.Project, Workspace: w.ID, Backend: w.Backend,
			Principal: grant.Principal, Mode: grant.Mode, Key: q.Key, SpecHash: hash, Spec: spec,
			Correlation: q.Correlation, Traceparent: q.Traceparent,
			Last: store.Attempt{
				ID: domain.NewID(domain.Attempt), Backend: w.Backend, No: 1, Token: 1, Decision: q.Decision, Grant: grant.ID, Until: grant.Until,
			},
		}
		mine, err = tx.AddRun(ctx, &r, q.Input)
		return err
	})
	if err != nil {
		return store.Run{}, err
	}
	if !mine {
		return b.sameRun(ctx, tenant, q.Key, hash)
	}
	b.drive(tenant, r.ID)
	return r, nil
}

func (b *Broker) sameRun(ctx context.Context, tenant, key, hash string) (r store.Run, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		r, err = tx.RunByKey(ctx, key)
		return err
	})
	if err == nil && r.SpecHash != hash {
		return store.Run{}, domain.Errorf(domain.KeyReused, "this key made a run with another spec")
	}
	return r, err
}

// Run returns a run with its attempts.
func (b *Broker) Run(ctx context.Context, tenant, id string) (r store.Run, attempts []store.Attempt, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		if r, err = tx.Run(ctx, id, false); err != nil {
			return err
		}
		attempts, err = tx.Attempts(ctx, id)
		return err
	})
	return r, attempts, err
}

// CancelRun asks for a stop (4A-F10). It returns when that is stored; the end of the run comes later.
// A run that has ended stays as it is. One whose outcome is unknown may still have a process: the stop
// is stored and passed on when the worker is there. If nobody can reach the process, the caller is
// told so.
func (b *Broker) CancelRun(ctx context.Context, tenant, id string, mode domain.CancelMode, by string) (store.Run, error) {
	if mode != domain.Graceful && mode != domain.Terminate {
		return store.Run{}, domain.Errorf(domain.Invalid, "a run is cancelled gracefully or by termination")
	}
	var r store.Run
	err := b.Store.In(ctx, tenant, func(tx *store.Tx) (err error) {
		if r, err = tx.Run(ctx, id, true); err != nil {
			return err
		}
		// Termination replaces a graceful stop, and not the other way round.
		news := r.CancelMode == "" || r.CancelMode == domain.Graceful && mode == domain.Terminate
		unknown := r.State == statemachine.RunUnknownOutcome
		if unknown {
			if err := stillThere(ctx, tx, id); err != nil {
				return err
			}
		}
		if !news || r.State != statemachine.RunAccepted && !r.State.Active() && !unknown {
			return nil
		}
		if r.CancelMode == "" {
			tx.Count(store.Cancellations) // A termination after a graceful stop is the same one.
		}
		r.CancelMode, r.CancelledBy = mode, by
		switch {
		case r.State == statemachine.RunAccepted:
			return tx.Move(ctx, &r, "R18", store.Outcome{Result: domain.Cancelled})
		case statemachine.Run.Allows("R7", r.State):
			return tx.Move(ctx, &r, "R7", store.Outcome{})
		}
		return tx.Save(ctx, &r)
	})
	if err != nil {
		if domain.Is(err, domain.OutcomeUnknown) {
			b.drive(tenant, id) // The process may have ended since. The worker looks again now.
		}
		return store.Run{}, err
	}
	b.tell(id)
	if r.State != statemachine.RunClosed {
		b.drive(tenant, id)
	}
	return r, nil
}

// stillThere refuses if nobody can reach the process of the run, by what was noted last.
func stillThere(ctx context.Context, tx *store.Tx, run string) error {
	report, err := tx.LastCleanup(ctx, domain.Run, run)
	switch {
	case domain.Is(err, domain.NotFound):
		return nil
	case err != nil:
		return err
	case leavesProcess(report):
		return domain.Errorf(domain.OutcomeUnknown, "a process of this run may still run, and its worker cannot stop it any more. The cleanup report names it")
	}
	return nil
}

// ResumeRun starts another attempt of a closed run that did not succeed (4A-F11, R17). It needs a
// decision of its own. Asking again with the same one returns the run. While a process of the attempt
// before may still run, it is refused: two of them would work on the same files.
func (b *Broker) ResumeRun(ctx context.Context, tenant, id, previous, decision string) (r store.Run, err error) {
	repeated := func(r store.Run) bool {
		return r.Last.Decision == decision && r.Last.Parent == previous && previous != ""
	}
	if r, _, err = b.Run(ctx, tenant, id); err != nil || repeated(r) {
		return r, err
	}
	grant, err := b.Policy.Verify(ctx, policy.Request{
		Ref: decision, Tenant: tenant, Action: policy.ResumeRun, Resource: id, Hash: r.SpecHash,
	})
	if err != nil {
		return store.Run{}, err
	}
	if grant.Project != r.Project || grant.Principal != r.Principal || grant.Mode != r.Mode {
		return store.Run{}, domain.Errorf(domain.DecisionRequired, "the decision is for another project, principal or mode")
	}
	// Its first attempt can be from a time before these rules.
	if err := errors.Join(r.Spec.Command.Startable(), grant.ForCommand(r.Spec.Command)); err != nil {
		return store.Run{}, err
	}
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		if r, err = tx.Run(ctx, id, true); err != nil || repeated(r) {
			return err
		}
		if r.Last.ID != previous {
			return domain.Errorf(domain.PreconditionFailed, "this is not the newest attempt of the run")
		}
		if r.State == statemachine.RunUnknownOutcome {
			return domain.Errorf(domain.OutcomeUnknown, "a process of this run may still run")
		}
		if r.State != statemachine.RunClosed || r.Result == domain.Succeeded {
			return domain.Errorf(domain.InvalidTransition, "only a closed run without success can be resumed")
		}
		w, err := tx.Workspace(ctx, r.Workspace)
		if err != nil {
			return err
		}
		if err := ready(ctx, tx, w); err != nil {
			return err
		}
		t, err := tx.Backend(ctx, r.Backend, false)
		if err != nil {
			return err
		}
		if err := t.Report.Satisfies(r.Spec); err != nil {
			return err
		}
		return tx.Resume(ctx, &r, store.Attempt{ID: domain.NewID(domain.Attempt), Decision: decision, Grant: grant.ID, Until: grant.Until})
	})
	if domain.Is(err, domain.OutcomeUnknown) {
		b.drive(tenant, id) // As for a stop.
	}
	if err != nil {
		return store.Run{}, err
	}
	b.tell(id)
	b.drive(tenant, id)
	return r, nil
}

// Events gives the stored events of a run from a number on, in order and without gaps, and follows it
// until the run is closed (4A-F12, 4A-N03). Everything it gives is stored already.
func (b *Broker) Events(ctx context.Context, tenant, id string, from uint64, follow bool, send func(store.Run, []store.Event) error) error {
	const page = 500
	next := int64(max(from, 1))
	if next < 1 {
		return domain.Errorf(domain.Invalid, "from_seq is out of range")
	}
	defer b.tell(id) // Whoever waits looks again, and nobody is left in the list.
	for {
		// Asked for before reading, so that nothing between the two is missed.
		news := b.newsOf(id)
		var r store.Run
		var some []store.Event
		err := b.Store.In(ctx, tenant, func(tx *store.Tx) (err error) {
			if r, err = tx.Run(ctx, id, false); err != nil {
				return err
			}
			some, err = tx.Events(ctx, id, next, page)
			return err
		})
		if err != nil {
			return err
		}
		if len(some) > 0 {
			if err := send(r, some); err != nil {
				return err
			}
			next = some[len(some)-1].Seq + 1
		}
		if len(some) == page {
			continue
		}
		if !follow || r.State == statemachine.RunClosed && next > r.LastSeq {
			return nil
		}
		if err := b.pause(ctx, news); err != nil {
			return err
		}
	}
}
