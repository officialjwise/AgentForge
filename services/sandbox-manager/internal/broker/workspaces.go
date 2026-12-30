package broker

import (
	"context"
	"path"
	"slices"
	"strconv"
	"time"
	"unicode"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// Origin ties what happens to the request that asked for it.
type Origin struct{ Correlation, Traceparent string }

// WorkspaceRequest asks for a workspace.
type WorkspaceRequest struct {
	Origin
	Key, Decision    string
	Project, Backend string
	Trust            domain.Trust
	IdleTTL          time.Duration
	Authorization    string
}

// Hash is what a decision about the workspace is bound to.
func (r WorkspaceRequest) Hash() (string, error) {
	return policy.ProjectionHash(policy.CreateWorkspace, map[string]any{
		"project_id": r.Project, "backend_id": r.Backend, "trust": string(r.Trust),
		"idle_ttl_seconds": strconv.FormatInt(int64(r.IdleTTL/time.Second), 10), "local_authorization_id": r.Authorization,
	})
}

func checkKey(key string) error {
	if len(key) < 16 || len(key) > 128 {
		return domain.Errorf(domain.Invalid, "an idempotency key has 16 to 128 characters")
	}
	for _, c := range key {
		if c <= ' ' || c > '~' {
			return domain.Errorf(domain.Invalid, "an idempotency key has visible ASCII characters only")
		}
	}
	return nil
}

func (r *WorkspaceRequest) check() error {
	if err := checkKey(r.Key); err != nil {
		return err
	}
	if _, err := domain.ParseID(domain.Project, r.Project); err != nil {
		return err
	}
	if r.Backend != "" {
		if _, err := domain.ParseID(domain.Backend, r.Backend); err != nil {
			return err
		}
	}
	if r.Authorization != "" {
		if _, err := domain.ParseID(domain.LocalAuthorization, r.Authorization); err != nil {
			return err
		}
	}
	if !r.Trust.Known() {
		return domain.Errorf(domain.Invalid, "a workspace is trusted or untrusted")
	}
	if r.IdleTTL == 0 {
		r.IdleTTL = idleTTL
	}
	if r.IdleTTL < time.Second || r.IdleTTL > longestTTL || r.IdleTTL%time.Second != 0 {
		return domain.Errorf(domain.Invalid, "the idle time is a number of seconds up to 30 days")
	}
	return nil
}

// CreateWorkspace makes a workspace, or returns the one that this key made.
func (b *Broker) CreateWorkspace(ctx context.Context, tenant string, r WorkspaceRequest) (store.Workspace, error) {
	if err := r.check(); err != nil {
		return store.Workspace{}, err
	}
	hash, err := r.Hash()
	if err != nil {
		return store.Workspace{}, err
	}
	if w, err := b.sameWorkspace(ctx, tenant, r.Key, hash); !domain.Is(err, domain.NotFound) {
		return w, err
	}
	grant, err := b.Policy.Verify(ctx, policy.Request{
		Ref: r.Decision, Tenant: tenant, Action: policy.CreateWorkspace, Resource: r.Project, Hash: hash,
	})
	if err != nil {
		return store.Workspace{}, err
	}
	if grant.Project != r.Project {
		return store.Workspace{}, domain.Errorf(domain.DecisionRequired, "the decision is about another project")
	}
	w := store.Workspace{
		ID: domain.NewID(domain.Workspace), Project: grant.Project, Trust: r.Trust, IdleTTL: r.IdleTTL, Authorization: r.Authorization,
		CreatedBy: grant.Principal, Key: r.Key, RequestHash: hash, Correlation: r.Correlation, Traceparent: r.Traceparent,
	}
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		target, err := b.place(ctx, tx, r)
		if err != nil {
			return err
		}
		w.Backend, w.Tenant = target.ID, tenant
		if err := permitted(ctx, tx, target, r.Authorization, grant.Principal); err != nil {
			return err
		}
		if err := tx.AddWorkspace(ctx, &w); err != nil {
			return err
		}
		return tx.UseDecision(ctx, r.Decision, domain.Workspace, w.ID)
	})
	if domain.Is(err, domain.Conflict) {
		// Somebody was faster with the same key.
		return b.sameWorkspace(ctx, tenant, r.Key, hash)
	}
	if err != nil {
		return store.Workspace{}, err
	}
	// From here on the caller may go away. The workspace is made all the same.
	gate := b.gate(w.ID)
	gate.Lock()
	defer gate.Unlock()
	return b.provision(tenant, w.ID)
}

func (b *Broker) sameWorkspace(ctx context.Context, tenant, key, hash string) (w store.Workspace, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		w, err = tx.WorkspaceByKey(ctx, key)
		return err
	})
	if err == nil && w.RequestHash != hash {
		return store.Workspace{}, domain.Errorf(domain.KeyReused, "this key made another workspace")
	}
	return w, err
}

// place finds the backend. Without a name only an isolated and verified one is taken (FR-RUN-003).
func (b *Broker) place(ctx context.Context, tx *store.Tx, r WorkspaceRequest) (store.Backend, error) {
	fits := func(t store.Backend) error {
		s := domain.RunSpec{Trust: r.Trust, RequiredIsolation: domain.TrustedLocalNone}
		if r.Trust == domain.Untrusted {
			s.RequiredIsolation = domain.Container
		}
		return t.Report.Satisfies(s)
	}
	if r.Backend != "" {
		t, err := tx.Backend(ctx, r.Backend, false)
		if err != nil {
			return t, err
		}
		if err := fits(t); err != nil {
			return t, err
		}
		_, err = b.usable(ctx, t.ID)
		return t, err
	}
	for after := ""; ; {
		page, err := tx.Backends(ctx, after, 100)
		if err != nil {
			return store.Backend{}, err
		}
		for _, t := range page {
			after = t.Name
			// A fake backend isolates nothing, whatever its report says.
			if !t.Report.Selectable() || fits(t) != nil || t.Kind == domain.Fake && !b.ChooseFake {
				continue
			}
			if _, err := b.usable(ctx, t.ID); err == nil {
				return t, nil
			}
		}
		if len(page) < 100 {
			return store.Backend{}, domain.Errorf(domain.BackendUnavailable, "no isolated backend is there. Trusted local execution has to be named")
		}
	}
}

// permitted checks the permission of the person for a directory of the local backend (4A-F16).
func permitted(ctx context.Context, tx *store.Tx, target store.Backend, authorization, principal string) error {
	refused := domain.Errorf(domain.LocalRootNotAuthorized, "this principal has no permission for a directory of this backend")
	if target.Kind != domain.Local {
		if authorization != "" {
			return domain.Errorf(domain.Invalid, "only a local backend has authorized directories")
		}
		return nil
	}
	if authorization == "" {
		return refused
	}
	a, err := tx.Authorization(ctx, authorization)
	if domain.CodeOf(err) == domain.NotFound || err == nil && (a.Backend != target.ID || a.Principal != principal || a.Revoked != nil) {
		return refused
	}
	return err
}

// provision makes a stored workspace (W2 to W4, W13). The caller holds its gate. Repeating it after
// an interruption is harmless, since the backend makes a workspace once.
func (b *Broker) provision(tenant, id string) (w store.Workspace, err error) {
	ctx, cancel := context.WithTimeout(b.ctx, workspaceTime)
	defer cancel()
	spec := domain.WorkspaceSpec{ID: id, Tenant: tenant}
	var conn *connection
	var revoked error
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		if w, err = tx.Workspace(ctx, id); err != nil {
			return err
		}
		spec.Trust = w.Trust
		if w.Authorization != "" {
			a, err := tx.Authorization(ctx, w.Authorization)
			if err != nil {
				return err
			}
			spec.LocalRoot = a.Root
			rule := ""
			switch w.State {
			case statemachine.WorkspaceRequested:
				rule = "W13"
			case statemachine.WorkspaceProvisioning:
				rule = "W4"
			}
			if a.Revoked != nil && rule != "" {
				revoked = domain.Errorf(domain.LocalRootNotAuthorized, "the permission to use this directory was revoked")
				return tx.MoveWorkspace(ctx, &w, rule, domain.LocalRootNotAuthorized)
			}
		}
		// Stored before the worker is asked, since its answer may be lost.
		conn = b.connected(w.Backend)
		first := conn != nil && w.Journal == ""
		if first {
			w.Journal = conn.journal
		}
		if w.State == statemachine.WorkspaceRequested {
			return tx.MoveWorkspace(ctx, &w, "W2", "")
		}
		if first && w.State == statemachine.WorkspaceProvisioning {
			return tx.Touch(ctx, &w, nil)
		}
		return nil
	})
	if err == nil {
		err = revoked
	}
	if err != nil || w.State != statemachine.WorkspaceProvisioning {
		return w, err
	}
	made := away()
	if conn != nil {
		made = conn.adapter.CreateWorkspace(ctx, spec)
	}
	finish, cancel := context.WithTimeout(b.ctx, callTime)
	defer cancel()
	err = b.Store.In(finish, tenant, func(tx *store.Tx) error {
		if w, err = tx.Workspace(finish, id); err != nil || w.State != statemachine.WorkspaceProvisioning {
			return err
		}
		if made != nil {
			return tx.MoveWorkspace(finish, &w, "W4", domain.CodeOf(made))
		}
		return tx.MoveWorkspace(finish, &w, "W3", "")
	})
	if err == nil && made != nil {
		b.Log.Warn("a workspace was not made", "workspace_id", id, "code", domain.CodeOf(made))
		return w, made
	}
	return w, err
}

// Workspace returns one with the backend it is on.
func (b *Broker) Workspace(ctx context.Context, tenant, id string) (w store.Workspace, t store.Backend, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		if w, err = tx.Workspace(ctx, id); err != nil {
			return err
		}
		t, err = tx.Backend(ctx, w.Backend, false)
		return err
	})
	return w, t, err
}

// DestroyWorkspace removes a workspace and says what was removed. One on hold is kept, and the
// report says so. Repeating it returns the last report, or tries again if files may still be there.
func (b *Broker) DestroyWorkspace(ctx context.Context, tenant, id string, version int64) (r domain.CleanupReport, err error) {
	gate := b.gate(id)
	gate.Lock()
	defer gate.Unlock()
	done := false
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		w, err := tx.Workspace(ctx, id)
		if err != nil {
			return err
		}
		if version != 0 && version != w.Version {
			return domain.Errorf(domain.PreconditionFailed, "the workspace has changed")
		}
		rule := "W7"
		switch w.State {
		case statemachine.WorkspaceTerminated:
			done = true
			r, err = tx.LastCleanup(ctx, domain.Workspace, id)
			return err
		case statemachine.WorkspaceQuarantined:
			done = true
			r = domain.NewCleanupReport("workspace", id)
			r.Retained = append(r.Retained, domain.CleanupItem{Kind: "file_tree", Ref: id, Reason: "quarantined"})
			return tx.AddCleanup(ctx, r)
		case statemachine.WorkspaceTerminating:
			return nil
		case statemachine.WorkspaceReady:
			rule = "W8"
		case statemachine.WorkspaceFailed:
			rule = "W12"
		}
		if b.connected(w.Backend) == nil {
			return away()
		}
		return b.terminating(ctx, tx, &w, rule)
	})
	if err != nil || done {
		return r, err
	}
	return b.terminate(tenant, id)
}

func (b *Broker) terminating(ctx context.Context, tx *store.Tx, w *store.Workspace, rule string) error {
	runs, err := tx.OtherRuns(ctx, w.ID, "")
	if err != nil {
		return err
	}
	if runs > 0 {
		return domain.Errorf(domain.InvalidTransition, "a workspace with runs that are not closed cannot be destroyed")
	}
	return tx.MoveWorkspace(ctx, w, rule, "")
}

// terminate removes the files of a workspace in the state terminating (W9, W14), and of no other: what is
// on hold is kept. The caller holds its gate, so nobody else changes the state meanwhile. Only a review puts a
// workspace on hold without the gate, so the removal waits until the worker was asked.
func (b *Broker) terminate(tenant, id string) (r domain.CleanupReport, err error) {
	ctx, cancel := context.WithTimeout(b.ctx, workspaceTime)
	defer cancel()
	var journal string
	var conn *connection
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		w, err := tx.Workspace(ctx, id)
		if err != nil {
			return err
		}
		if w.State != statemachine.WorkspaceTerminating {
			return domain.Errorf(domain.InvalidTransition, "the workspace is %s, so its files are not removed", w.State)
		}
		journal = w.Journal
		if conn = b.connected(w.Backend); conn == nil {
			return nil
		}
		if free, err := b.reviewed(ctx, tx, conn, id); err != nil || free {
			return err
		}
		return notReviewed() // The sweep tries it again.
	})
	if err != nil {
		return r, err
	}
	if conn == nil {
		return r, away() // It is done when the backend is there again.
	}
	if r, err = conn.adapter.DestroyWorkspace(ctx, id); err != nil {
		return r, err
	}
	if journal != "" && journal != conn.journal {
		// This worker never knew the workspace, so it has removed nothing. The one that made it is gone,
		// and its files may be where they were.
		r.Retained = append(r.Retained, domain.CleanupItem{Kind: "file_tree", Ref: id, Reason: "may_still_exist"})
	}
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		w, err := tx.Workspace(ctx, id)
		if err != nil {
			return err
		}
		return tx.WorkspaceCleaned(ctx, &w, r, left(r))
	})
	return r, err
}

// left says why the files of a destroyed workspace may still be there, and nothing if they are gone.
func left(r domain.CleanupReport) domain.Code {
	for _, item := range slices.Concat(r.Retained, r.Failed) {
		switch {
		case item.Kind != "file_tree":
		case item.Reason == "may_still_exist":
			return domain.BackendUnavailable // The one that made them.
		case item.Reason == "root_not_authorized":
			return domain.LocalRootNotAuthorized
		default:
			return domain.Internal
		}
	}
	return ""
}

func checkReason(reason string) error {
	if n := len([]rune(reason)); n < 1 || n > 500 {
		return domain.Errorf(domain.Invalid, "a reason of 1 to 500 characters is needed")
	}
	for _, c := range reason {
		if !unicode.IsPrint(c) {
			return domain.Errorf(domain.Invalid, "a reason is plain text")
		}
	}
	return nil
}

// Hold puts a workspace on hold or releases it (W10, W11, W15, W16). Runs that are active go on: whoever holds
// a workspace decides about them separately. New ones, and every use of the files, are refused.
func (b *Broker) Hold(ctx context.Context, tenant, id string, hold bool, reason, by string) (w store.Workspace, t store.Backend, err error) {
	if err := checkReason(reason); err != nil {
		return w, t, err
	}
	gate := b.gate(id)
	gate.Lock()
	defer gate.Unlock()
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		if w, err = tx.Workspace(ctx, id); err != nil {
			return err
		}
		if t, err = tx.Backend(ctx, w.Backend, false); err != nil {
			return err
		}
		if !hold {
			active, err := tx.ActiveRuns(ctx, id)
			if err != nil {
				return err
			}
			if active > 0 {
				return domain.Errorf(domain.InvalidTransition, "a workspace with an active run cannot be released")
			}
		}
		return tx.Hold(ctx, &w, hold, reason, by)
	})
	if err == nil {
		b.wakeAll()
		if !hold {
			b.review(b.connected(w.Backend)) // What a settled run left there was kept until now.
		}
	}
	return w, t, err
}

// sweepForever goes on with what was interrupted and ends what was idle for too long.
func (b *Broker) sweepForever() {
	for b.wait(b.Sweep) {
		tenants, err := b.Store.Tenants(b.ctx)
		if err != nil {
			continue
		}
		for _, tenant := range tenants {
			b.sweep(tenant)
		}
	}
}

func (b *Broker) sweep(tenant string) {
	var todo []store.Workspace
	err := b.Store.In(b.ctx, tenant, func(tx *store.Tx) (err error) {
		todo, err = tx.WorkspacesToDo(b.ctx)
		return err
	})
	if err != nil {
		return
	}
	for _, w := range todo {
		gate := b.gate(w.ID)
		if !gate.TryLock() {
			continue // Somebody is at it.
		}
		b.goOn(tenant, w.ID)
		gate.Unlock()
	}
}

// goOn does what a workspace is waiting for. The caller holds its gate. The workspace is read again: the
// round may have been busy with others for minutes, and somebody may have put this one on hold.
func (b *Broker) goOn(tenant, id string) {
	var w store.Workspace
	err := b.Store.In(b.ctx, tenant, func(tx *store.Tx) (err error) {
		w, err = tx.Workspace(b.ctx, id)
		return err
	})
	if err != nil {
		return // The next round looks again.
	}
	if b.connected(w.Backend) == nil {
		// A workspace that was asked for is not made much later. Its caller has gone long ago.
		if w.State != statemachine.WorkspaceRequested && w.State != statemachine.WorkspaceProvisioning || time.Since(w.LastActivity) < workspaceTime {
			return
		}
	}
	switch w.State {
	case statemachine.WorkspaceRequested, statemachine.WorkspaceProvisioning:
		_, err = b.provision(tenant, w.ID)
	case statemachine.WorkspaceIdle:
		moved := false
		err = b.Store.In(b.ctx, tenant, func(tx *store.Tx) error {
			// Read once more with the change: a run may have used it since.
			w, err := tx.Workspace(b.ctx, w.ID)
			if err != nil || w.State != statemachine.WorkspaceIdle || time.Since(w.LastActivity) < w.IdleTTL {
				return err
			}
			moved = true
			return b.terminating(b.ctx, tx, &w, "W7")
		})
		if err != nil || !moved {
			break
		}
		fallthrough
	case statemachine.WorkspaceTerminating:
		_, err = b.terminate(tenant, w.ID)
	}
	if err != nil {
		b.Log.Warn("a workspace needs another look", "workspace_id", w.ID, "code", domain.CodeOf(err))
	}
}

// ---- Permission for a directory ------------------------------------------------------------------

// RootHash is what a decision about a directory is bound to.
func RootHash(backendID, root string) (string, error) {
	return policy.ProjectionHash(policy.AuthorizeRoot, map[string]any{"backend_id": backendID, "root_path": root})
}

// AuthorizeRoot stores that a person allows a directory for local workspaces. The worker has to be
// started with the same one, and refuses a home directory and what is above it.
func (b *Broker) AuthorizeRoot(ctx context.Context, tenant, backendID, root, decision string) (a store.Authorization, err error) {
	if !path.IsAbs(root) || path.Clean(root) != root || root == "/" || len(root) > 1024 || checkReason(root[:min(len(root), 500)]) != nil {
		return a, domain.Errorf(domain.Invalid, "a root is an absolute path without . and .., and not /")
	}
	hash, err := RootHash(backendID, root)
	if err != nil {
		return a, err
	}
	grant, err := b.Policy.Verify(ctx, policy.Request{Ref: decision, Tenant: tenant, Action: policy.AuthorizeRoot, Resource: backendID, Hash: hash})
	if err != nil {
		return a, err
	}
	a = store.Authorization{ID: domain.NewID(domain.LocalAuthorization), Backend: backendID, Principal: grant.Principal, Root: root}
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		t, err := tx.Backend(ctx, backendID, false)
		if err != nil {
			return err
		}
		if t.Kind != domain.Local {
			return domain.Errorf(domain.Invalid, "only a local backend has authorized directories")
		}
		if a, err = tx.AddAuthorization(ctx, a); err != nil {
			return err
		}
		return tx.UseDecision(ctx, decision, domain.LocalAuthorization, a.ID)
	})
	return a, err
}

// RevokeRoot takes the permission back. Workspaces in the directory stay, and nobody can use them
// except to destroy them. A run that is active goes on.
func (b *Broker) RevokeRoot(ctx context.Context, tenant, id, by string) (a store.Authorization, err error) {
	err = b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		a, err = tx.RevokeAuthorization(ctx, id, by)
		return err
	})
	return a, err
}

// ---- Files ---------------------------------------------------------------------------------------

// files calls f with the files of a workspace that may be used, and keeps it from being destroyed or
// held meanwhile. What f returns is published after it was done. If anything comes between the two, a
// crash, a timeout, a lost connection or an error of the database, the change is there and its event is
// not.
func (b *Broker) files(ctx context.Context, tenant, id string, by auth.Caller, f func(context.Context, backend.Files) (*events.FileChange, error)) error {
	gate := b.gate(id)
	gate.RLock()
	defer gate.RUnlock()
	var w store.Workspace
	var conn *connection
	err := b.Store.In(ctx, tenant, func(tx *store.Tx) (err error) {
		if w, err = tx.Workspace(ctx, id); err != nil {
			return err
		}
		if err := ready(ctx, tx, w); err != nil {
			return err
		}
		if conn = b.connected(w.Backend); conn == nil {
			return nil
		}
		if free, err := b.reviewed(ctx, tx, conn, id); err != nil || free {
			return err
		}
		return notReviewed()
	})
	if err != nil {
		return err
	}
	if conn == nil {
		return away()
	}
	found, err := conn.adapter.Files(id)
	if err != nil {
		return err
	}
	// A write goes to its end even if the caller leaves, so that its event is not lost.
	call, cancel := context.WithTimeout(b.ctx, callTime)
	defer cancel()
	change, err := f(call, found)
	if err != nil {
		return err
	}
	if change == nil && time.Since(w.LastActivity) < min(w.IdleTTL/4, time.Minute) {
		return nil
	}
	if change != nil {
		change.Workspace, change.ChangedBy = id, by.Service
	}
	return b.Store.In(call, tenant, func(tx *store.Tx) error {
		w, err := tx.Workspace(call, id)
		if err != nil {
			return err
		}
		return tx.Touch(call, &w, change)
	})
}
