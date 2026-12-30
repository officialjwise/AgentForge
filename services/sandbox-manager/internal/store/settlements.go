package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
)

// Settlement is a row of runtime.run_settlements: what a person stated about an attempt whose outcome
// nobody could determine. It is never changed.
type Settlement struct {
	Run, Attempt, Decision   string
	Principal, Mode, Service string
	Statement                domain.Statement
	Reason                   string
	SeenSeq                  uint64
	SeenReport               string // Empty if there was none.
	Worker                   domain.WorkerThen
	WorkerBoot               string
	At                       time.Time
	// Contradicted is when a worker found the process alive after all.
	Contradicted *time.Time
}

// Settle closes a run for good on the word of a person (R23). The caller holds the run and has checked
// everything. The outcome stays unknown.
func (tx *Tx) Settle(ctx context.Context, r *Run, s Settlement) error {
	attempt, err1 := raw(domain.Attempt, r.Last.ID)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	run, err3 := raw(domain.Run, r.ID)
	decision, err4 := raw(domain.Decision, s.Decision)
	report, err5 := nullable(domain.Cleanup, s.SeenReport)
	if err := errors.Join(err1, err2, err3, err4, err5); err != nil {
		return err
	}
	if err := tx.UseDecision(ctx, s.Decision, domain.Attempt, r.Last.ID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO runtime.run_settlements(attempt_id,tenant_id,run_id,decision_id,principal_id,mode,
 service_id,statement,reason,seen_seq,seen_cleanup_id,worker,worker_boot_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
		attempt, tenant, run, decision, s.Principal, s.Mode, s.Service, s.Statement, s.Reason, int64(s.SeenSeq), report, s.Worker,
		text(s.WorkerBoot)); err != nil {
		return err
	}
	if err := tx.Record(ctx, r, time.Now(), events.Settled{
		Run: r.ID, Attempt: r.Last.ID, Decision: s.Decision, Principal: s.Principal, Statement: string(s.Statement), Worker: string(s.Worker),
	}); err != nil {
		return err
	}
	return tx.Move(ctx, r, "R23", Outcome{Reason: domain.OutcomeUnknown})
}

const settlementColumns = `s.run_id,s.attempt_id,s.decision_id,s.principal_id,s.mode,s.service_id,s.statement,s.reason,s.seen_seq,
 s.seen_cleanup_id,s.worker,s.worker_boot_id,s.created_at,
 (SELECT f.created_at FROM runtime.settlement_findings f WHERE f.attempt_id=s.attempt_id AND f.finding='still_running')`

func scanSettlement(row pgx.CollectableRow) (s Settlement, err error) {
	var run, attempt, decision [16]byte
	var report *[16]byte
	var seen int64
	var boot *string
	err = row.Scan(&run, &attempt, &decision, &s.Principal, &s.Mode, &s.Service, &s.Statement, &s.Reason, &seen, &report, &s.Worker, &boot,
		&s.At, &s.Contradicted)
	s.Run, s.Attempt, s.Decision = external(domain.Run, run), external(domain.Attempt, attempt), external(domain.Decision, decision)
	s.SeenSeq, s.SeenReport, s.WorkerBoot = uint64(seen), optional(domain.Cleanup, report), value(boot)
	return s, err
}

// Settlement returns what was stated about an attempt, or runtime.not_found.
func (tx *Tx) Settlement(ctx context.Context, attempt string) (s Settlement, err error) {
	id, err := raw(domain.Attempt, attempt)
	if err != nil {
		return s, err
	}
	rows, err := tx.Query(ctx, "SELECT "+settlementColumns+" FROM runtime.run_settlements s WHERE s.attempt_id=$1", id)
	if err != nil {
		return s, err
	}
	s, err = pgx.CollectExactlyOneRow(rows, scanSettlement)
	return s, known(err)
}

// ToReview lists the settled attempts of a backend, dispatched under a journal, of which nobody knows yet
// that their process has ended.
func (tx *Tx) ToReview(ctx context.Context, backend, journal string) ([]Settlement, error) {
	id, err := raw(domain.Backend, backend)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "SELECT "+settlementColumns+` FROM runtime.run_settlements s
 JOIN runtime.run_attempts a ON a.id=s.attempt_id
 WHERE a.backend_id=$1 AND a.journal_id=$2
  AND NOT EXISTS (SELECT 1 FROM runtime.settlement_findings f WHERE f.attempt_id=s.attempt_id AND f.finding='ended')
 ORDER BY s.created_at,s.attempt_id`, id, journal)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanSettlement)
}

// SettledIn lists the attempts of a workspace that were dispatched under a journal and settled, and of which
// nobody knows yet that their process has ended.
func (tx *Tx) SettledIn(ctx context.Context, workspace, journal string) ([]string, error) {
	id, err := raw(domain.Workspace, workspace)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT s.attempt_id FROM runtime.run_settlements s
 JOIN runtime.run_attempts a ON a.id=s.attempt_id JOIN runtime.runs r ON r.id=s.run_id
 WHERE r.workspace_id=$1 AND a.journal_id=$2
  AND NOT EXISTS (SELECT 1 FROM runtime.settlement_findings f WHERE f.attempt_id=s.attempt_id AND f.finding='ended')`, id, journal)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (string, error) {
		var attempt [16]byte
		err := row.Scan(&attempt)
		return external(domain.Attempt, attempt), err
	})
}

// Found stores what a worker found about a settled attempt. False means that it was known.
func (tx *Tx) Found(ctx context.Context, attempt, finding string) (bool, error) {
	id, err1 := raw(domain.Attempt, attempt)
	tenant, err2 := raw(domain.Tenant, tx.Tenant)
	if err := errors.Join(err1, err2); err != nil {
		return false, err
	}
	tag, err := tx.Exec(ctx, "INSERT INTO runtime.settlement_findings(tenant_id,attempt_id,finding) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
		tenant, id, finding)
	return tag.RowsAffected() == 1, err
}

// Contradict records that the process of a settled attempt was still there, and keeps everybody out of its
// workspace. A workspace that is on hold already, or that is gone, stays as it is.
func (tx *Tx) Contradict(ctx context.Context, r *Run, s Settlement, by string) error {
	news, err := tx.Found(ctx, s.Attempt, "still_running")
	if err != nil || !news {
		return err
	}
	// The event names the attempt that was settled, which need not be the newest one any more.
	if err := tx.Record(ctx, r, time.Now(), events.Contradicted{Run: r.ID, Attempt: s.Attempt, Statement: string(s.Statement)}); err != nil {
		return err
	}
	w, err := tx.Workspace(ctx, r.Workspace)
	if err != nil || !statemachine.Workspace.Allows("W10", w.State) {
		return err
	}
	return tx.Hold(ctx, &w, true, "a process of a run was still there after a person had stated otherwise", by)
}
