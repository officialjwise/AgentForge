package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
)

// Run is a row of runtime.runs with its newest attempt.
type Run struct {
	ID, Tenant, Project, Workspace, Backend string
	Principal, Mode, Key                    string
	SpecHash                                string
	Spec                                    domain.RunSpec
	State                                   statemachine.RunState
	Result                                  domain.Result
	Reason                                  domain.Code
	CancelMode                              domain.CancelMode
	CancelledBy                             string
	Correlation, Traceparent                string
	LastSeq                                 int64
	Since, Created, Updated                 time.Time
	Version                                 int64
	// Last is the newest attempt, the only one that can change.
	Last Attempt
}

// Attempt is a row of runtime.run_attempts.
type Attempt struct {
	ID, Parent, Backend string
	No                  int
	State               statemachine.AttemptState
	Token               uint64
	Source              uint64
	Journal, Decision   string
	Grant               string
	// Boot is the start of the machine under which the worker was asked to start the attempt.
	Boot string
	// Until is when the decision stops being good for a start.
	Until          *time.Time
	Started, Ended *time.Time
	Exit           *domain.Exit
	// Lost is when the broker lost the attempt for the last time.
	Lost *time.Time
	// Recovered means that the exit became known only after the worker had lost the process, or after the
	// outcome was called unknown.
	Recovered bool
}

const runColumns = `id,project_id,workspace_id,backend_id,principal_id,mode,idempotency_key,spec_hash,spec,state,result,
 reason_code,cancel_mode,cancelled_by,correlation_id,traceparent,last_seq,state_since,created_at,updated_at,version`

func (tx *Tx) scanRun(row pgx.CollectableRow) (r Run, err error) {
	var id, project, workspace, b [16]byte
	var hash []byte
	var spec string
	var result, reason, mode, by *string
	err = row.Scan(&id, &project, &workspace, &b, &r.Principal, &r.Mode, &r.Key, &hash, &spec, &r.State, &result, &reason, &mode, &by,
		&r.Correlation, &r.Traceparent, &r.LastSeq, &r.Since, &r.Created, &r.Updated, &r.Version)
	if err != nil {
		return r, err
	}
	r.ID, r.Tenant, r.Project = external(domain.Run, id), tx.Tenant, external(domain.Project, project)
	r.Workspace, r.Backend = external(domain.Workspace, workspace), external(domain.Backend, b)
	r.SpecHash, r.Result, r.Reason = digest(hash), domain.Result(value(result)), domain.Code(value(reason))
	r.CancelMode, r.CancelledBy = domain.CancelMode(value(mode)), value(by)
	r.Spec, err = domain.ParseRunSpec([]byte(spec))
	return r, err
}

// active is what RunState.Active means.
const active = "state IN ('provisioning','ready','running','stopping','lost','reconciling')"

const attemptColumns = `id,parent_attempt_id,backend_id,attempt_no,state,fencing_token,source_seq,journal_id,decision_id,
 grant_id,valid_until,started_at,ended_at,exit,lost_at,recovered,boot_id`

func scanAttempt(row pgx.CollectableRow) (a Attempt, err error) {
	var id, b, decision [16]byte
	var parent *[16]byte
	var token, source int64
	var journal, grant, boot *string
	var exit []byte
	err = row.Scan(&id, &parent, &b, &a.No, &a.State, &token, &source, &journal, &decision, &grant, &a.Until, &a.Started, &a.Ended, &exit,
		&a.Lost, &a.Recovered, &boot)
	if err != nil {
		return a, err
	}
	a.ID, a.Parent, a.Backend = external(domain.Attempt, id), optional(domain.Attempt, parent), external(domain.Backend, b)
	a.Token, a.Source, a.Journal, a.Grant = uint64(token), uint64(source), value(journal), value(grant)
	a.Boot = value(boot)
	a.Decision = external(domain.Decision, decision)
	if exit != nil {
		a.Exit = &domain.Exit{}
		err = json.Unmarshal(exit, a.Exit)
	}
	return a, err
}

// Attempts returns the attempts of a run, the oldest first.
func (tx *Tx) Attempts(ctx context.Context, run string) ([]Attempt, error) {
	id, err := raw(domain.Run, run)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "SELECT "+attemptColumns+" FROM runtime.run_attempts WHERE run_id=$1 ORDER BY attempt_no", id)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanAttempt)
}

func (tx *Tx) run(ctx context.Context, rest string, args ...any) (Run, error) {
	rows, err := tx.Query(ctx, "SELECT "+runColumns+" FROM runtime.runs "+rest, args...)
	if err != nil {
		return Run{}, err
	}
	r, err := pgx.CollectExactlyOneRow(rows, tx.scanRun)
	if err != nil {
		return r, err
	}
	id, _ := raw(domain.Run, r.ID)
	rows, err = tx.Query(ctx, "SELECT "+attemptColumns+" FROM runtime.run_attempts WHERE run_id=$1 ORDER BY attempt_no DESC LIMIT 1", id)
	if err != nil {
		return r, err
	}
	r.Last, err = pgx.CollectExactlyOneRow(rows, scanAttempt)
	if errors.Is(err, pgx.ErrNoRows) {
		return r, errNoAttempt
	}
	return r, err
}

// Run returns a run. With lock nobody else changes it before the transaction ends.
func (tx *Tx) Run(ctx context.Context, id string, lock bool) (Run, error) {
	u, err := raw(domain.Run, id)
	if err != nil {
		return Run{}, err
	}
	if lock {
		return tx.run(ctx, "WHERE id=$1 FOR NO KEY UPDATE", u)
	}
	return tx.run(ctx, "WHERE id=$1", u)
}

// RunByKey finds the run that an idempotency key made (4A-F04).
func (tx *Tx) RunByKey(ctx context.Context, key string) (Run, error) {
	return tx.run(ctx, "WHERE idempotency_key=$1", key)
}

// Unfinished lists the runs that a broker has to go on with.
func (tx *Tx) Unfinished(ctx context.Context) ([]string, error) {
	rows, err := tx.Query(ctx, "SELECT id FROM runtime.runs WHERE state<>'closed' ORDER BY id")
	if err != nil {
		return nil, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[[16]byte])
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = external(domain.Run, id)
	}
	return out, err
}

// OtherRuns counts the runs of a workspace that are not closed, without the given one.
func (tx *Tx) OtherRuns(ctx context.Context, workspace, except string) (n int, err error) {
	w, err := raw(domain.Workspace, workspace)
	if err != nil {
		return 0, err
	}
	u, err := nullable(domain.Run, except)
	if err != nil {
		return 0, err
	}
	err = tx.QueryRow(ctx, `SELECT count(*) FROM runtime.runs WHERE workspace_id=$1 AND state NOT IN ('closed','accepted')
 AND id IS DISTINCT FROM $2`, w, u).Scan(&n)
	return n, err
}

// ActiveRuns counts the runs of a workspace that a worker may hold.
func (tx *Tx) ActiveRuns(ctx context.Context, workspace string) (n int, err error) {
	w, err := raw(domain.Workspace, workspace)
	if err != nil {
		return 0, err
	}
	err = tx.QueryRow(ctx, "SELECT count(*) FROM runtime.runs WHERE workspace_id=$1 AND "+active, w).Scan(&n)
	return n, err
}

// RunsIn counts the runs of a workspace that are in one of the states.
func (tx *Tx) RunsIn(ctx context.Context, workspace string, states ...statemachine.RunState) (n int, err error) {
	w, err := raw(domain.Workspace, workspace)
	if err != nil {
		return 0, err
	}
	names := make([]string, len(states))
	for i, s := range states {
		names[i] = string(s)
	}
	err = tx.QueryRow(ctx, "SELECT count(*) FROM runtime.runs WHERE workspace_id=$1 AND state=ANY($2)", w, names).Scan(&n)
	return n, err
}

// AddRun stores a new run, its input and its first attempt (R1, A1). False means that the key is taken.
func (tx *Tx) AddRun(ctx context.Context, r *Run, input []byte) (bool, error) {
	id, err1 := raw(domain.Run, r.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	project, err3 := raw(domain.Project, r.Project)
	workspace, err4 := raw(domain.Workspace, r.Workspace)
	b, err5 := raw(domain.Backend, r.Backend)
	hash, err6 := undigest(r.SpecHash)
	spec, err7 := r.Spec.Canonical()
	if err := errors.Join(err1, err2, err3, err4, err5, err6, err7); err != nil {
		return false, err
	}
	r.State, r.Version = statemachine.RunAccepted, 1
	// It waits for another transaction with the same key and then does nothing.
	err := tx.QueryRow(ctx, `INSERT INTO runtime.runs(id,tenant_id,project_id,workspace_id,backend_id,principal_id,mode,
 idempotency_key,spec_hash,spec,state,correlation_id,traceparent) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
 ON CONFLICT (tenant_id,idempotency_key) DO NOTHING RETURNING created_at,updated_at,state_since`,
		id, tenant, project, workspace, b, r.Principal, r.Mode, r.Key, hash, string(spec), r.State, r.Correlation, r.Traceparent).
		Scan(&r.Created, &r.Updated, &r.Since)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if len(input) > 0 {
		if _, err := tx.Exec(ctx, "INSERT INTO runtime.run_inputs(run_id,tenant_id,content) VALUES($1,$2,$3)", id, tenant, input); err != nil {
			return false, err
		}
	}
	if err := tx.addAttempt(ctx, r); err != nil {
		return false, err
	}
	tx.Count(RunsAccepted)
	return true, tx.runEvent(ctx, r, time.Now(), events.StateChange{Run: r.ID, Attempt: r.Last.ID, To: string(r.State)})
}

// addAttempt stores r.Last. Its decision is used up in the same transaction.
func (tx *Tx) addAttempt(ctx context.Context, r *Run) error {
	a := &r.Last
	if err := tx.UseDecision(ctx, a.Decision, domain.Attempt, a.ID); err != nil {
		return err
	}
	id, err1 := raw(domain.Attempt, a.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	run, err3 := raw(domain.Run, r.ID)
	parent, err4 := nullable(domain.Attempt, a.Parent)
	b, err5 := raw(domain.Backend, a.Backend)
	decision, err6 := raw(domain.Decision, a.Decision)
	if err := errors.Join(err1, err2, err3, err4, err5, err6); err != nil {
		return err
	}
	a.State = statemachine.AttemptCreated
	_, err := tx.Exec(ctx, `INSERT INTO runtime.run_attempts(id,tenant_id,run_id,attempt_no,parent_attempt_id,backend_id,state,
 fencing_token,decision_id,grant_id,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		id, tenant, run, a.No, parent, b, a.State, int64(a.Token), decision, text(a.Grant), a.Until)
	return err
}

// Input returns the bytes that a run was given, or NotFound if they are not there.
func (tx *Tx) Input(ctx context.Context, run string) (content []byte, err error) {
	id, err := raw(domain.Run, run)
	if err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, "SELECT content FROM runtime.run_inputs WHERE run_id=$1", id).Scan(&content)
	return content, known(err)
}

// dropInputs deletes the inputs of runs that get no other attempt, in the transaction that decides so.
func (tx *Tx) dropInputs(ctx context.Context, which string, id [16]byte) error {
	_, err := tx.Exec(ctx, "DELETE FROM runtime.run_inputs WHERE run_id IN (SELECT id FROM runtime.runs WHERE "+which+")", id)
	return err
}

// Over says whether the decision of an attempt has ended, by the clock of the database at this moment.
// now() would not do: it is the start of the transaction, and that may have waited for a lock since.
func (tx *Tx) Over(ctx context.Context, attempt string) (over bool, err error) {
	id, err := raw(domain.Attempt, attempt)
	if err != nil {
		return false, err
	}
	err = tx.QueryRow(ctx, "SELECT coalesce(valid_until<=clock_timestamp(),false) FROM runtime.run_attempts WHERE id=$1", id).Scan(&over)
	return over, err
}

// Passed says whether a time is over, by the same clock as Over. Nil is never over.
func (tx *Tx) Passed(ctx context.Context, until *time.Time) (over bool, err error) {
	err = tx.QueryRow(ctx, "SELECT coalesce($1::timestamptz<=clock_timestamp(),false)", until).Scan(&over)
	return over, err
}

// Resume adds an attempt to a closed run (R17).
func (tx *Tx) Resume(ctx context.Context, r *Run, next Attempt) error {
	next.No, next.Token, next.Parent, next.Backend = r.Last.No+1, r.Last.Token+1, r.Last.ID, r.Backend
	from := r.State
	to, err := statemachine.Run.Next("R17", from)
	if err != nil {
		return err
	}
	r.Last = next
	if err := tx.addAttempt(ctx, r); err != nil {
		return err
	}
	r.State, r.Result, r.Reason, r.CancelMode, r.CancelledBy, r.Since = to, "", "", "", "", time.Now()
	tx.Count(RunsResumed)
	return tx.runEvent(ctx, r, r.Since, events.StateChange{Run: r.ID, Attempt: next.ID, From: text(from), To: string(to)})
}

// Outcome is what a transition may set.
type Outcome struct {
	Result domain.Result
	Reason domain.Code
	Exit   *domain.Exit
	// Recovered belongs to Exit.
	Recovered bool
	At        time.Time // Zero is now.
}

// Move applies a rule of the run table, what it means for the attempt, and the event.
func (tx *Tx) Move(ctx context.Context, r *Run, rule string, o Outcome) error {
	from := r.State
	to, err := statemachine.Run.Next(rule, from)
	if err != nil {
		return err
	}
	if o.At.IsZero() {
		o.At = time.Now()
	}
	now := time.Now()
	switch rule {
	case "R10":
		r.Last.Lost = &now
	case "R22":
		// The attempt ended when its process did, and not when the broker gave up asking.
		r.Last.Ended, r.Reason = nil, ""
	}
	if err := tx.moveAttempt(ctx, r, rule, o); err != nil {
		return err
	}
	r.State, r.Since = to, now
	switch to {
	case statemachine.RunClosed:
		tx.Count(RunsClosed)
	case statemachine.RunUnknownOutcome:
		tx.Count(RunsUnknown)
	}
	if o.Result != "" {
		r.Result = o.Result
	}
	if to == statemachine.RunClosed && r.Result == domain.Succeeded {
		id, err := raw(domain.Run, r.ID)
		if err != nil {
			return err
		}
		if err := tx.dropInputs(ctx, "id=$1", id); err != nil {
			return err
		}
	}
	if o.Reason != "" {
		r.Reason = o.Reason
	}
	change := events.StateChange{Run: r.ID, Attempt: r.Last.ID, From: text(from), To: string(to), Reason: text(o.Reason)}
	if to == statemachine.RunExited {
		change.Result = text(r.Result)
	}
	return tx.runEvent(ctx, r, o.At, change)
}

func (tx *Tx) moveAttempt(ctx context.Context, r *Run, rule string, o Outcome) error {
	next, err := statemachine.AttemptFor(rule, r.Last.State)
	if err != nil {
		return err
	}
	return tx.SetAttempt(ctx, r, next, o)
}

// SetAttempt stores the state of the newest attempt, its journal and the number of its last event.
func (tx *Tx) SetAttempt(ctx context.Context, r *Run, state statemachine.AttemptState, o Outcome) error {
	a := &r.Last
	a.State = state
	if state == statemachine.AttemptStarted && a.Started == nil {
		a.Started = &o.At
	}
	if state.Terminal() && a.Ended == nil {
		a.Ended = &o.At
	}
	var exit []byte
	if o.Exit != nil {
		a.Exit, a.Recovered = o.Exit, o.Recovered
	}
	if a.Exit != nil {
		var err error
		if exit, err = json.Marshal(a.Exit); err != nil {
			return err
		}
	}
	id, err := raw(domain.Attempt, a.ID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE runtime.run_attempts SET state=$2,source_seq=$3,journal_id=$4,started_at=$5,ended_at=$6,exit=$7,
 lost_at=$8,recovered=$9,boot_id=$10 WHERE id=$1`, id, a.State, int64(a.Source), text(a.Journal), a.Started, a.Ended, exit, a.Lost, a.Recovered,
		text(a.Boot))
	return err
}

// Record adds an event that changes no state.
func (tx *Tx) Record(ctx context.Context, r *Run, at time.Time, data events.Data) error {
	return tx.runEvent(ctx, r, at, data)
}

// AddArtifact stores a reference. The same one again changes nothing.
func (tx *Tx) AddArtifact(ctx context.Context, r *Run, kind string, ref domain.ArtifactRef) error {
	id, err1 := raw(domain.Artifact, ref.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	run, err3 := raw(domain.Run, r.ID)
	attempt, err4 := raw(domain.Attempt, r.Last.ID)
	hash, err5 := undigest(ref.SHA256)
	if err := errors.Join(err1, err2, err3, err4, err5); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO runtime.artifacts(id,tenant_id,run_id,attempt_id,kind,sha256,size_bytes,media_type,storage_ref)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (id) DO NOTHING`,
		id, tenant, run, attempt, kind, hash, int64(ref.Size), ref.MediaType, "worker:"+r.Backend+"/"+ref.SHA256)
	return err
}

// Artifacts lists the references of a run, those after the given one.
func (tx *Tx) Artifacts(ctx context.Context, run, after string, limit int) ([]domain.ArtifactRef, error) {
	id, err := raw(domain.Run, run)
	if err != nil {
		return nil, err
	}
	last, err := nullable(domain.Artifact, after)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id,sha256,size_bytes,media_type FROM runtime.artifacts
 WHERE run_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3`, id, last, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (a domain.ArtifactRef, err error) {
		var id [16]byte
		var hash []byte
		var size int64
		err = row.Scan(&id, &hash, &size, &a.MediaType)
		a.ID, a.SHA256, a.Size = external(domain.Artifact, id), digest(hash), uint64(size)
		return a, err
	})
}

// Save stores changes of a run that are no transition: a request to cancel, for example.
func (tx *Tx) Save(ctx context.Context, r *Run) error {
	id, err := raw(domain.Run, r.ID)
	if err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE runtime.runs SET state=$3,result=$4,reason_code=$5,cancel_mode=$6,cancelled_by=$7,last_seq=$8,
 state_since=$9,updated_at=now(),version=version+1 WHERE id=$1 AND version=$2`,
		id, r.Version, r.State, text(r.Result), text(r.Reason), text(r.CancelMode), text(r.CancelledBy), r.LastSeq, r.Since)
	return won(tag, err, &r.Version)
}

func (tx *Tx) runEvent(ctx context.Context, r *Run, at time.Time, data events.Data) error {
	r.LastSeq++
	if err := tx.Save(ctx, r); err != nil {
		return err
	}
	origin := events.Origin{Tenant: tx.Tenant, Correlation: r.Correlation, Traceparent: r.Traceparent}
	s, err := tx.publish(ctx, origin, events.Subject{Type: "run", ID: r.ID}, r.LastSeq, at, data)
	if err != nil {
		return err
	}
	tenant, _ := raw(domain.Tenant, tx.Tenant)
	run, _ := raw(domain.Run, r.ID)
	attempt, err := raw(domain.Attempt, r.Last.ID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO runtime.run_events(tenant_id,run_id,seq,event_id,attempt_id,type,payload,occurred_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, tenant, run, r.LastSeq, [16]byte(s.id), attempt, data.Type(), s.body, at)
	return err
}

// Closed stores the report of a run's cleanup, if there was anything to clean, and closes it (R16).
func (tx *Tx) Closed(ctx context.Context, r *Run, report *domain.CleanupReport) error {
	if report != nil {
		if err := tx.AddCleanup(ctx, *report); err != nil {
			return err
		}
		if err := tx.runEvent(ctx, r, time.Now(), cleaned(*report)); err != nil {
			return err
		}
	}
	return tx.Move(ctx, r, "R16", Outcome{})
}

// Event is a row of runtime.run_events.
type Event struct {
	Seq         int64
	ID, Attempt string
	Type        events.Type
	Payload     json.RawMessage
	OccurredAt  time.Time
}

// Part is a part of an output, as its event describes it.
type Part struct {
	Seq int64
	events.Output
}

// Output finds the next part of an output of an attempt: the first one after an event that reaches beyond a
// position, or ends there because of a limit. It returns nil if there is none yet.
func (tx *Tx) Output(ctx context.Context, run, attempt, stream string, after int64, position uint64) (*Part, error) {
	id, err1 := raw(domain.Run, run)
	of, err2 := raw(domain.Attempt, attempt)
	if err := errors.Join(err1, err2); err != nil {
		return nil, err
	}
	p := &Part{}
	var payload []byte
	err := tx.QueryRow(ctx, `SELECT seq,payload FROM runtime.run_events
 WHERE run_id=$1 AND seq>$2 AND attempt_id=$3 AND type=$4 AND payload->>'stream'=$5
  AND ((payload->>'byte_offset')::numeric+(payload->>'byte_length')::numeric>$6::bigint
   OR (payload->>'byte_offset')::numeric+(payload->>'byte_length')::numeric=$6::bigint AND (payload->>'truncated')::boolean)
 ORDER BY seq LIMIT 1`, id, after, of, events.OutputRecorded, stream, int64(position)).Scan(&p.Seq, &payload)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return p, json.Unmarshal(payload, &p.Output)
}

// Events returns events of a run from a number on.
func (tx *Tx) Events(ctx context.Context, run string, from int64, limit int) ([]Event, error) {
	id, err := raw(domain.Run, run)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT seq,event_id,attempt_id,type,payload,occurred_at FROM runtime.run_events
 WHERE run_id=$1 AND seq>=$2 ORDER BY seq LIMIT $3`, id, from, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (e Event, err error) {
		var id, attempt [16]byte
		err = row.Scan(&e.Seq, &id, &attempt, &e.Type, &e.Payload, &e.OccurredAt)
		e.ID, e.Attempt = external(domain.Event, id), external(domain.Attempt, attempt)
		return e, err
	})
}
