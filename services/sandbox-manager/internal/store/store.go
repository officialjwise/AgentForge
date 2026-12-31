// Package store is the runtime schema in PostgreSQL. Every access has the scope of one tenant, which
// row-level security enforces, and every transition writes its event and outbox row with it.
package store

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
)

// Store gives access to the schema as the role af_runtime.
type Store struct {
	db       *pgxpool.Pool
	producer events.Producer
	counts   [counters]atomic.Int64
}

// New takes a pool of the role af_runtime.
func New(db *pgxpool.Pool, version string) *Store {
	u := domain.NewUUID()
	h := hex.EncodeToString(u[:])
	return &Store{db: db, producer: events.Producer{
		Service: "runtime-broker", Version: version,
		Instance: h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:],
	}}
}

// Tx is a transaction with the scope of one tenant.
type Tx struct {
	pgx.Tx
	store  *Store
	Tenant string
	counts [counters]int64
}

// raw is the form of an ID in the database. A wrong ID is a refusal, which every caller expects.
func raw(p domain.Prefix, id string) ([16]byte, error) {
	u, err := domain.ParseID(p, id)
	return [16]byte(u), err
}

func nullable(p domain.Prefix, id string) (*[16]byte, error) {
	if id == "" {
		return nil, nil
	}
	u, err := raw(p, id)
	return &u, err
}

func external(p domain.Prefix, u [16]byte) string { return domain.FormatID(p, domain.UUID(u)) }

func optional(p domain.Prefix, u *[16]byte) string {
	if u == nil {
		return ""
	}
	return external(p, *u)
}

func digest(b []byte) string { return "sha256:" + hex.EncodeToString(b) }

func undigest(s string) ([]byte, error) {
	b, err := hex.DecodeString(strings.TrimPrefix(s, "sha256:"))
	if err != nil || len(b) != 32 {
		return nil, domain.Errorf(domain.Invalid, "this is not a digest")
	}
	return b, nil
}

func text[S ~string](s S) *string { return events.Text(s) }

func value(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// In runs a function in a transaction of a tenant. An error undoes everything.
//
// Rows are locked in the order run, workspace, permission, tenant, backend, and with FOR NO KEY UPDATE. The
// stronger FOR UPDATE would wait for every transaction that has a foreign key to the row, which is
// each one that writes an event, and two of those then wait for each other.
func (s *Store) In(ctx context.Context, tenant string, f func(*Tx) error) error {
	id, err := raw(domain.Tenant, tenant)
	if err != nil {
		return err
	}
	scoped := &Tx{store: s, Tenant: tenant}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT set_config('app.tenant_id',$1::uuid::text,true)", id); err != nil {
			return err
		}
		scoped.Tx = tx
		return f(scoped)
	})
	if err != nil {
		return known(err)
	}
	for c, n := range scoped.counts {
		s.counts[c].Add(n)
	}
	return nil
}

// known gives errors of the database a code, and hides their text.
func known(err error) error {
	var refusal *domain.Error
	var pg *pgconn.PgError
	switch {
	case err == nil, errors.As(err, &refusal), errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return err
	case errors.Is(err, pgx.ErrNoRows):
		return domain.Errorf(domain.NotFound, "there is no such resource").Because(err)
	case errors.As(err, &pg) && pg.Code == "23505":
		return domain.Errorf(domain.Conflict, "this exists already").Because(err)
	}
	return domain.Errorf(domain.DependencyUnavailable, "the database did not do this").Because(err)
}

// Ready checks the connection.
func (s *Store) Ready(ctx context.Context) error { return known(s.db.Ping(ctx)) }

// Alone makes sure that no other broker works on this schema. The lock belongs to one connection. If
// that breaks, lost is closed and the broker has to stop, since another one may have begun.
func (s *Store) Alone(ctx context.Context) (lost <-chan struct{}, release func(), err error) {
	conn, err := s.db.Acquire(ctx)
	if err != nil {
		return nil, nil, known(err)
	}
	var mine bool
	if err := conn.QueryRow(ctx, "SELECT pg_try_advisory_lock(hashtextextended('runtime.broker',0))").Scan(&mine); err != nil || !mine {
		conn.Release()
		if err == nil {
			err = domain.Errorf(domain.Conflict, "another broker works on this database")
		}
		return nil, nil, known(err)
	}
	// The connection leaves the pool, so the lock ends with it if nothing else ends it.
	held := conn.Hijack()
	watch, stop := context.WithCancel(context.Background())
	gone, ended := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(ended)
		for {
			select {
			case <-watch.Done():
				return
			case <-time.After(2 * time.Second):
			}
			ping, cancel := context.WithTimeout(watch, 5*time.Second)
			err := held.Ping(ping)
			cancel()
			if err != nil && watch.Err() == nil {
				close(gone)
				return
			}
		}
	}()
	return gone, func() {
		stop()
		<-ended
		closing, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		// The server notices a closed connection only a little later. Until then a broker that starts
		// right after this one would be refused.
		_, _ = held.Exec(closing, "SELECT pg_advisory_unlock(hashtextextended('runtime.broker',0))")
		_ = held.Close(closing)
	}, nil
}

// Tenants lists every tenant that has used the runtime.
func (s *Store) Tenants(ctx context.Context) ([]string, error) {
	rows, err := s.db.Query(ctx, "SELECT tenant_id FROM runtime.tenant_scopes ORDER BY tenant_id")
	if err != nil {
		return nil, known(err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[[16]byte])
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = external(domain.Tenant, id)
	}
	return out, known(err)
}

// ---- Backends ------------------------------------------------------------------------------------

// Backend is a row of runtime.backends.
type Backend struct {
	ID, Tenant, Name string
	Kind             domain.Kind
	Health           domain.Health
	Connected        bool
	Report           domain.CapabilityReport
	Journal          string
	Created          time.Time
	Version          int64
}

const backendColumns = "id,kind,name,status,reason_codes,last_heartbeat_at,connected,capability_report,journal_id,created_at,version"

func (tx *Tx) scanBackend(row pgx.CollectableRow) (b Backend, err error) {
	var id [16]byte
	var heard *time.Time
	var report []byte
	err = row.Scan(&id, &b.Kind, &b.Name, &b.Health.State, &b.Health.ReasonCodes, &heard, &b.Connected, &report, &b.Journal, &b.Created, &b.Version)
	if err != nil {
		return b, err
	}
	b.ID, b.Tenant = external(domain.Backend, id), tx.Tenant
	if heard != nil {
		b.Health.LastHeartbeat = heard.UTC()
	}
	return b, json.Unmarshal(report, &b.Report)
}

// Register makes a backend or updates the one with this name (4A-F01).
func (tx *Tx) Register(ctx context.Context, name string, kind domain.Kind, by string, r domain.Registration) (Backend, error) {
	tenant, err := raw(domain.Tenant, tx.Tenant)
	if err != nil {
		return Backend{}, err
	}
	report, err := json.Marshal(r.Capabilities)
	if err != nil {
		return Backend{}, err
	}
	if _, err := tx.Exec(ctx, "INSERT INTO runtime.tenant_scopes(tenant_id) VALUES($1) ON CONFLICT DO NOTHING", tenant); err != nil {
		return Backend{}, err
	}
	rows, err := tx.Query(ctx, `INSERT INTO runtime.backends(id,tenant_id,kind,name,status,last_heartbeat_at,connected,
 capability_report,journal_id,worker_build,registered_by) VALUES($1,$2,$3,$4,'healthy',now(),true,$5,$6,$7,$8)
 ON CONFLICT (tenant_id,name) DO UPDATE SET status='healthy',reason_codes='{}',last_heartbeat_at=now(),connected=true,
 capability_report=excluded.capability_report,journal_id=excluded.journal_id,worker_build=excluded.worker_build,
 registered_by=excluded.registered_by,updated_at=now(),version=backends.version+1
 WHERE backends.kind=excluded.kind RETURNING `+backendColumns,
		[16]byte(domain.NewUUID()), tenant, kind, name, report, r.JournalID, r.Build, by)
	if err != nil {
		return Backend{}, err
	}
	b, err := pgx.CollectExactlyOneRow(rows, tx.scanBackend)
	if errors.Is(err, pgx.ErrNoRows) {
		return b, domain.Errorf(domain.Conflict, "a backend of another kind has this name")
	}
	return b, err
}

// SetHealth records what is known about a backend now.
func (tx *Tx) SetHealth(ctx context.Context, id string, h domain.Health, connected bool) error {
	u, err := raw(domain.Backend, id)
	if err != nil {
		return err
	}
	if h.ReasonCodes == nil {
		h.ReasonCodes = []string{}
	}
	_, err = tx.Exec(ctx, `UPDATE runtime.backends SET status=$2,reason_codes=$3,last_heartbeat_at=greatest(last_heartbeat_at,$4),
 connected=$5,updated_at=now(),version=version+1 WHERE id=$1`, u, h.State, h.ReasonCodes, h.LastHeartbeat, connected)
	return err
}

// Disconnected marks every backend as gone. The broker does so when it starts.
func (tx *Tx) Disconnected(ctx context.Context) error {
	_, err := tx.Exec(ctx, `UPDATE runtime.backends SET connected=false,status='unavailable',
 reason_codes='{worker.disconnected}',updated_at=now(),version=version+1 WHERE connected`)
	return err
}

// Backend returns one, locked if its runs are counted next.
func (tx *Tx) Backend(ctx context.Context, id string, lock bool) (Backend, error) {
	u, err := raw(domain.Backend, id)
	if err != nil {
		return Backend{}, err
	}
	query := "SELECT " + backendColumns + " FROM runtime.backends WHERE id=$1"
	if lock {
		query += " FOR NO KEY UPDATE"
	}
	rows, err := tx.Query(ctx, query, u)
	if err != nil {
		return Backend{}, err
	}
	return pgx.CollectExactlyOneRow(rows, tx.scanBackend)
}

// Backends lists them by name.
func (tx *Tx) Backends(ctx context.Context, after string, limit int) ([]Backend, error) {
	rows, err := tx.Query(ctx, "SELECT "+backendColumns+" FROM runtime.backends WHERE name>$1 ORDER BY name LIMIT $2", after, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, tx.scanBackend)
}

// Room says whether another run may start: below the limit of the backend and below that of the
// tenant. Both rows stay locked until the transaction ends, so two starts never see the same place.
func (tx *Tx) Room(ctx context.Context, b Backend, perTenant int) (bool, error) {
	tenant, err := raw(domain.Tenant, tx.Tenant)
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, "SELECT 1 FROM runtime.tenant_scopes WHERE tenant_id=$1 FOR NO KEY UPDATE", tenant); err != nil {
		return false, err
	}
	b, err = tx.Backend(ctx, b.ID, true)
	if err != nil {
		return false, err
	}
	id, _ := raw(domain.Backend, b.ID)
	var here, all int
	err = tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE backend_id=$1),count(*) FROM runtime.runs WHERE `+active, id).Scan(&here, &all)
	return here < b.Report.MaxConcurrentRuns && all < perTenant, err
}

// UseDecision marks a decision as used. A second use is refused, whoever asks.
func (tx *Tx) UseDecision(ctx context.Context, decision string, p domain.Prefix, usedFor string) error {
	d, err := raw(domain.Decision, decision)
	if err != nil {
		return domain.Errorf(domain.DecisionRequired, "this is not a decision")
	}
	id, err := raw(p, usedFor)
	if err != nil {
		return err
	}
	tenant, err := raw(domain.Tenant, tx.Tenant)
	if err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, "INSERT INTO runtime.used_decisions(decision_id,tenant_id,used_for) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", d, tenant, id)
	if err == nil && tag.RowsAffected() == 0 {
		return domain.Errorf(domain.DecisionRequired, "this decision has been used")
	}
	return err
}

// ---- Local authorizations ------------------------------------------------------------------------

// Authorization is a row of runtime.local_authorizations (4A-F16).
type Authorization struct {
	ID, Backend, Principal, Root string
	Created                      time.Time
	Revoked                      *time.Time
}

func (tx *Tx) AddAuthorization(ctx context.Context, a Authorization) (Authorization, error) {
	id, err1 := raw(domain.LocalAuthorization, a.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	b, err3 := raw(domain.Backend, a.Backend)
	if err := errors.Join(err1, err2, err3); err != nil {
		return a, err
	}
	err := tx.QueryRow(ctx, `INSERT INTO runtime.local_authorizations(id,tenant_id,backend_id,principal_id,root_path)
 VALUES($1,$2,$3,$4,$5) RETURNING created_at`, id, tenant, b, a.Principal, a.Root).Scan(&a.Created)
	return a, err
}

// Authorization returns one, locked against a revocation in the meantime.
func (tx *Tx) Authorization(ctx context.Context, id string) (a Authorization, err error) {
	u, err := raw(domain.LocalAuthorization, id)
	if err != nil {
		return a, err
	}
	var b [16]byte
	err = tx.QueryRow(ctx, `SELECT backend_id,principal_id,root_path,created_at,revoked_at FROM runtime.local_authorizations
 WHERE id=$1 FOR NO KEY UPDATE`, u).Scan(&b, &a.Principal, &a.Root, &a.Created, &a.Revoked)
	a.ID, a.Backend = id, external(domain.Backend, b)
	return a, known(err)
}

// RevokeAuthorization takes a permission back for good. Nothing starts in its workspaces any more.
func (tx *Tx) RevokeAuthorization(ctx context.Context, id, by string) (Authorization, error) {
	a, err := tx.Authorization(ctx, id)
	if err != nil || a.Revoked != nil {
		return a, err
	}
	u, _ := raw(domain.LocalAuthorization, id)
	err = tx.QueryRow(ctx, "UPDATE runtime.local_authorizations SET revoked_at=now(),revoked_by=$2 WHERE id=$1 RETURNING revoked_at", u, by).Scan(&a.Revoked)
	if err != nil {
		return a, err
	}
	return a, tx.dropInputs(ctx, "workspace_id IN (SELECT id FROM runtime.workspaces WHERE local_authorization_id=$1)", u)
}

// ---- Workspaces ----------------------------------------------------------------------------------

// Workspace is a row of runtime.workspaces.
type Workspace struct {
	ID, Tenant, Project, Backend string
	State                        statemachine.WorkspaceState
	Trust                        domain.Trust
	IdleTTL                      time.Duration
	LastActivity                 time.Time
	HoldReason, HeldBy           string
	HeldFrom                     statemachine.WorkspaceState // The state before the hold.
	Authorization, CreatedBy     string
	Key, RequestHash             string
	Correlation, Traceparent     string
	Journal                      string // Of the worker that was asked first to make it.
	LastSeq                      int64
	Created                      time.Time
	Version                      int64
}

const workspaceColumns = `id,project_id,backend_id,state,trust,idle_ttl_seconds,last_activity_at,hold_reason,held_by,
 local_authorization_id,created_by,idempotency_key,request_hash,correlation_id,traceparent,journal_id,held_from,last_seq,created_at,version`

func (tx *Tx) scanWorkspace(row pgx.CollectableRow) (w Workspace, err error) {
	var id, project, b [16]byte
	var auth *[16]byte
	var hold, by, journal, from *string
	var ttl int64
	var hash []byte
	err = row.Scan(&id, &project, &b, &w.State, &w.Trust, &ttl, &w.LastActivity, &hold, &by, &auth, &w.CreatedBy, &w.Key, &hash,
		&w.Correlation, &w.Traceparent, &journal, &from, &w.LastSeq, &w.Created, &w.Version)
	w.ID, w.Tenant, w.Project, w.Backend = external(domain.Workspace, id), tx.Tenant, external(domain.Project, project), external(domain.Backend, b)
	w.IdleTTL, w.HoldReason, w.HeldBy = time.Duration(ttl)*time.Second, value(hold), value(by)
	w.Journal, w.HeldFrom = value(journal), statemachine.WorkspaceState(value(from))
	w.Authorization, w.RequestHash = optional(domain.LocalAuthorization, auth), digest(hash)
	return w, err
}

func (tx *Tx) workspaces(ctx context.Context, rest string, args ...any) ([]Workspace, error) {
	rows, err := tx.Query(ctx, "SELECT "+workspaceColumns+" FROM runtime.workspaces "+rest, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, tx.scanWorkspace)
}

func one[T any](all []T, err error) (T, error) {
	var none T
	if err == nil && len(all) == 0 {
		err = pgx.ErrNoRows
	}
	if err != nil {
		return none, err
	}
	return all[0], nil
}

// Workspace returns one and locks it.
func (tx *Tx) Workspace(ctx context.Context, id string) (Workspace, error) {
	u, err := raw(domain.Workspace, id)
	if err != nil {
		return Workspace{}, err
	}
	return one(tx.workspaces(ctx, "WHERE id=$1 FOR NO KEY UPDATE", u))
}

// WorkspaceByKey finds the workspace that an idempotency key made.
func (tx *Tx) WorkspaceByKey(ctx context.Context, key string) (Workspace, error) {
	return one(tx.workspaces(ctx, "WHERE idempotency_key=$1", key))
}

// WorkspacesToDo lists workspaces that a broker has to go on with: interrupted ones, and idle ones
// whose time is over.
func (tx *Tx) WorkspacesToDo(ctx context.Context) ([]Workspace, error) {
	return tx.workspaces(ctx, `WHERE state IN ('requested','provisioning','terminating')
 OR (state='idle' AND last_activity_at+idle_ttl_seconds*interval '1 second'<now()) ORDER BY id LIMIT 500`)
}

// AddWorkspace stores a new workspace in the state requested (W1).
func (tx *Tx) AddWorkspace(ctx context.Context, w *Workspace) error {
	id, err1 := raw(domain.Workspace, w.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	project, err3 := raw(domain.Project, w.Project)
	b, err4 := raw(domain.Backend, w.Backend)
	auth, err5 := nullable(domain.LocalAuthorization, w.Authorization)
	hash, err6 := undigest(w.RequestHash)
	if err := errors.Join(err1, err2, err3, err4, err5, err6); err != nil {
		return err
	}
	w.State, w.Version = statemachine.WorkspaceRequested, 1
	err := tx.QueryRow(ctx, `INSERT INTO runtime.workspaces(id,tenant_id,project_id,backend_id,state,trust,idle_ttl_seconds,
 local_authorization_id,created_by,idempotency_key,request_hash,correlation_id,traceparent)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING created_at,last_activity_at`,
		id, tenant, project, b, w.State, w.Trust, int64(w.IdleTTL/time.Second), auth, w.CreatedBy, w.Key, hash, w.Correlation, w.Traceparent).
		Scan(&w.Created, &w.LastActivity)
	if err != nil {
		return err
	}
	return tx.workspaceEvent(ctx, w, events.WorkspaceChange{Workspace: w.ID, Project: w.Project, Backend: w.Backend, To: string(w.State)})
}

// MoveWorkspace applies a rule of the workspace table with its event.
func (tx *Tx) MoveWorkspace(ctx context.Context, w *Workspace, rule string, reason domain.Code) error {
	from := w.State
	to, err := statemachine.Workspace.Next(rule, from)
	if err != nil {
		return err
	}
	w.State = to
	if to == statemachine.WorkspaceIdle {
		w.LastActivity = time.Now()
	}
	switch to {
	case statemachine.WorkspaceTerminating, statemachine.WorkspaceTerminated, statemachine.WorkspaceFailed:
		// Nothing starts in it any more, not even after a hold (W15). Its removal can take long.
		id, err := raw(domain.Workspace, w.ID)
		if err != nil {
			return err
		}
		if err := tx.dropInputs(ctx, "workspace_id=$1", id); err != nil {
			return err
		}
	}
	return tx.workspaceEvent(ctx, w, events.WorkspaceChange{
		Workspace: w.ID, Project: w.Project, Backend: w.Backend, From: text(from), To: string(to), Reason: text(reason),
	})
}

// Hold puts a workspace on hold or releases it, and keeps who did so and why (W10, W11). A hold makes
// nothing usable that was not so before: such a workspace has failed after its release (W15), and one
// with a run that is not closed is in use again (W16).
func (tx *Tx) Hold(ctx context.Context, w *Workspace, hold bool, reason, by string) error {
	id, err1 := raw(domain.Workspace, w.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	if err := errors.Join(err1, err2); err != nil {
		return err
	}
	action, rule := "hold", "W10"
	if hold {
		w.HoldReason, w.HeldBy, w.HeldFrom = reason, by, w.State
	} else {
		runs, err := tx.OtherRuns(ctx, w.ID, "")
		if err != nil {
			return err
		}
		action, rule = "release", "W11"
		switch {
		case !w.HeldFrom.Usable():
			rule = "W15"
		case runs > 0:
			rule = "W16"
		}
		w.HoldReason, w.HeldBy, w.HeldFrom = "", "", ""
	}
	if err := tx.MoveWorkspace(ctx, w, rule, ""); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "INSERT INTO runtime.workspace_holds(id,tenant_id,workspace_id,action,reason,actor) VALUES($1,$2,$3,$4,$5,$6)",
		[16]byte(domain.NewUUID()), tenant, id, action, reason, by)
	return err
}

// Touch records that somebody used the files, and what was changed, if anything was.
func (tx *Tx) Touch(ctx context.Context, w *Workspace, change *events.FileChange) error {
	w.LastActivity = time.Now()
	if change != nil {
		return tx.workspaceEvent(ctx, w, *change)
	}
	return tx.saveWorkspace(ctx, w)
}

func (tx *Tx) saveWorkspace(ctx context.Context, w *Workspace) error {
	id, err := raw(domain.Workspace, w.ID)
	if err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE runtime.workspaces SET state=$3,last_activity_at=$4,hold_reason=$5,held_by=$6,last_seq=$7,
 journal_id=$8,held_from=$9,updated_at=now(),version=version+1 WHERE id=$1 AND version=$2`,
		id, w.Version, w.State, w.LastActivity, text(w.HoldReason), text(w.HeldBy), w.LastSeq, text(w.Journal), text(w.HeldFrom))
	return won(tag, err, &w.Version)
}

// won checks that the row still had the version that was read.
func won(tag pgconn.CommandTag, err error, version *int64) error {
	if err == nil && tag.RowsAffected() != 1 {
		return domain.Errorf(domain.PreconditionFailed, "somebody else changed this at the same time")
	}
	*version++
	return err
}

func (tx *Tx) workspaceEvent(ctx context.Context, w *Workspace, data events.Data) error {
	w.LastSeq++
	if err := tx.saveWorkspace(ctx, w); err != nil {
		return err
	}
	origin := events.Origin{Tenant: tx.Tenant, Correlation: w.Correlation, Traceparent: w.Traceparent}
	_, err := tx.publish(ctx, origin, events.Subject{Type: "workspace", ID: w.ID}, w.LastSeq, time.Now(), data)
	return err
}

// publish puts an event into the outbox and returns its data as it is stored.
func (tx *Tx) publish(ctx context.Context, o events.Origin, s events.Subject, seq int64, at time.Time, data events.Data) (stored, error) {
	id := domain.NewUUID()
	body, err := json.Marshal(data)
	if err != nil {
		return stored{}, err
	}
	envelope, err := json.Marshal(events.Seal(tx.store.producer, o, s, domain.FormatID(domain.Event, id), seq, at, data.Type(), body))
	if err != nil {
		return stored{}, err
	}
	tenant, err := raw(domain.Tenant, tx.Tenant)
	if err != nil {
		return stored{}, err
	}
	_, err = tx.Exec(ctx, "INSERT INTO runtime.outbox_events(id,tenant_id,event) VALUES($1,$2,$3)", [16]byte(id), tenant, envelope)
	return stored{id, body}, err
}

type stored struct {
	id   domain.UUID
	body []byte
}

// AddCleanup stores a report.
func (tx *Tx) AddCleanup(ctx context.Context, r domain.CleanupReport) error {
	prefix := domain.Workspace
	if r.ScopeType == "run" {
		prefix = domain.Run
	}
	id, err1 := raw(domain.Cleanup, r.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	scope, err3 := raw(prefix, r.ScopeID)
	body, err4 := json.Marshal(r)
	if err := errors.Join(err1, err2, err3, err4); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "INSERT INTO runtime.cleanup_reports(id,tenant_id,scope_type,scope_id,report) VALUES($1,$2,$3,$4,$5)",
		id, tenant, r.ScopeType, scope, body)
	tx.Count(Cleanups)
	if len(r.Failed) > 0 {
		tx.Count(CleanupsFailed)
	}
	return err
}

// LastCleanup returns the newest report about a workspace or a run.
func (tx *Tx) LastCleanup(ctx context.Context, kind domain.Prefix, scope string) (r domain.CleanupReport, err error) {
	id, err := raw(kind, scope)
	if err != nil {
		return r, err
	}
	var body []byte
	if err := tx.QueryRow(ctx, "SELECT report FROM runtime.cleanup_reports WHERE scope_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1", id).Scan(&body); err != nil {
		return r, known(err)
	}
	return r, json.Unmarshal(body, &r)
}

// WorkspaceCleaned stores the report of a destroyed workspace and ends its life (W9). If its files may
// still be there, left says why, and the workspace has failed instead (W14).
func (tx *Tx) WorkspaceCleaned(ctx context.Context, w *Workspace, r domain.CleanupReport, left domain.Code) error {
	if err := tx.AddCleanup(ctx, r); err != nil {
		return err
	}
	if err := tx.workspaceEvent(ctx, w, cleaned(r)); err != nil {
		return err
	}
	if left != "" {
		return tx.MoveWorkspace(ctx, w, "W14", left)
	}
	return tx.MoveWorkspace(ctx, w, "W9", "")
}

func cleaned(r domain.CleanupReport) events.Cleaned {
	return events.Cleaned{
		Cleanup: r.ID, ScopeType: r.ScopeType, ScopeID: r.ScopeID, Removed: len(r.Removed), Retained: len(r.Retained), Failed: len(r.Failed),
	}
}

var errNoAttempt = fmt.Errorf("a run without an attempt")
