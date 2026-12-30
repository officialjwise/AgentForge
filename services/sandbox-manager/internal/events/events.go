// Package events defines what the runtime tells others: the data of its events and their envelope
// (version 2 of the control plane's). The schemas are in packages/contracts/runtime/events.
package events

import (
	"encoding/json"
	"strconv"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// Type is the name of an event (docs/api/conventions.md section 4.2).
type Type string

const (
	RunStateChanged        Type = "run.state.changed"
	ProcessStarted         Type = "run.process.started"
	OutputRecorded         Type = "run.output.recorded"
	ProcessExited          Type = "run.process.exited"
	ArtifactCreated        Type = "run.artifact.created"
	CleanupCompleted       Type = "runtime.cleanup.completed"
	RunSettled             Type = "run.settled"
	SettlementContradicted Type = "run.settlement.contradicted"
	WorkspaceStateChanged  Type = "workspace.state.changed"
	WorkspaceFileChanged   Type = "workspace.file.changed"
)

// All lists every type.
var All = []Type{RunStateChanged, ProcessStarted, OutputRecorded, ProcessExited, ArtifactCreated, CleanupCompleted,
	RunSettled, SettlementContradicted, WorkspaceStateChanged, WorkspaceFileChanged}

// Data is what an event says. An absent value is null, never a guess.
type Data interface{ Type() Type }

type StateChange struct {
	Run     string  `json:"run_id"`
	Attempt string  `json:"attempt_id"`
	From    *string `json:"from_state"`
	To      string  `json:"to_state"`
	Result  *string `json:"result"`
	Reason  *string `json:"reason_code"`
}

type Started struct {
	Run     string  `json:"run_id"`
	Attempt string  `json:"attempt_id"`
	Process string  `json:"process_id"`
	PID     int64   `json:"os_pid"`
	BootID  *string `json:"boot_id"`
	// Program may name a file of a customer, so the envelope is c3. Null if it is not known. New in version 1.1.
	Program *domain.Program `json:"program"`
}

type Output struct {
	Run       string              `json:"run_id"`
	Attempt   string              `json:"attempt_id"`
	Process   string              `json:"process_id"`
	Stream    string              `json:"stream"`
	Offset    uint64              `json:"byte_offset"`
	Length    uint64              `json:"byte_length"`
	Artifact  *domain.ArtifactRef `json:"artifact"`
	Truncated bool                `json:"truncated"`
}

// ExitData has either a code or a signal.
type ExitData struct {
	Code      *int             `json:"exit_code"`
	Signal    *string          `json:"signal"`
	Duration  int64            `json:"duration_ms"`
	Truncated bool             `json:"output_truncated"`
	Cause     domain.StopCause `json:"cause"`
	// Details are null if they are not known. New in version 1.2.
	Details *domain.ExitDetails `json:"details"`
}

type Exited struct {
	Run     string   `json:"run_id"`
	Attempt string   `json:"attempt_id"`
	Process string   `json:"process_id"`
	Exit    ExitData `json:"exit"`
	// Recovered means that this became known only after the worker had lost the process, or after the
	// outcome of the run was called unknown. New in version 1.1.
	Recovered bool `json:"recovered"`
}

type Artifact struct {
	Run      string             `json:"run_id"`
	Attempt  string             `json:"attempt_id"`
	Artifact domain.ArtifactRef `json:"artifact"`
	Kind     string             `json:"kind"`
}

// Cleaned has counts. The report itself is read through the API.
type Cleaned struct {
	Cleanup   string `json:"cleanup_id"`
	ScopeType string `json:"scope_type"`
	ScopeID   string `json:"scope_id"`
	Removed   int    `json:"removed"`
	Retained  int    `json:"retained"`
	Failed    int    `json:"failed"`
}

// Settled says that a person has closed a run whose outcome nobody could determine. The words of the
// person are not here. They are read by whoever may read settlements.
type Settled struct {
	Run       string `json:"run_id"`
	Attempt   string `json:"attempt_id"`
	Decision  string `json:"decision_id"`
	Principal string `json:"principal_id"`
	Statement string `json:"statement"`
	Worker    string `json:"worker"`
}

// Contradicted says that the process of a settled attempt was still there after all.
type Contradicted struct {
	Run       string `json:"run_id"`
	Attempt   string `json:"attempt_id"`
	Statement string `json:"statement"`
}

type WorkspaceChange struct {
	Workspace string  `json:"workspace_id"`
	Project   string  `json:"project_id"`
	Backend   string  `json:"backend_id"`
	From      *string `json:"from_state"`
	To        string  `json:"to_state"`
	Reason    *string `json:"reason_code"`
}

// FileChange names a path, which may say something about a customer. Its envelope is c3.
type FileChange struct {
	Workspace string  `json:"workspace_id"`
	Path      string  `json:"path"`
	Operation string  `json:"operation"`
	Old       *string `json:"old_sha256"`
	New       *string `json:"new_sha256"`
	ChangedBy string  `json:"changed_by"`
}

func (StateChange) Type() Type     { return RunStateChanged }
func (Started) Type() Type         { return ProcessStarted }
func (Output) Type() Type          { return OutputRecorded }
func (Exited) Type() Type          { return ProcessExited }
func (Artifact) Type() Type        { return ArtifactCreated }
func (Cleaned) Type() Type         { return CleanupCompleted }
func (Settled) Type() Type         { return RunSettled }
func (Contradicted) Type() Type    { return SettlementContradicted }
func (WorkspaceChange) Type() Type { return WorkspaceStateChanged }
func (FileChange) Type() Type      { return WorkspaceFileChanged }

// Text is nil for an empty string.
func Text[S ~string](s S) *string {
	if s == "" {
		return nil
	}
	t := string(s)
	return &t
}

// NewExit keeps the one of code and signal that is true.
func NewExit(e domain.Exit) ExitData {
	d := ExitData{Duration: e.DurationMS, Truncated: e.OutputTruncated, Cause: e.Cause, Signal: Text(e.Signal), Details: e.Details}
	if d.Signal == nil {
		d.Code = &e.Code
	}
	return d
}

// Exit converts back.
func (d ExitData) Exit() domain.Exit {
	e := domain.Exit{Code: -1, DurationMS: d.Duration, OutputTruncated: d.Truncated, Cause: d.Cause, Details: d.Details}
	if d.Signal != nil {
		e.Signal = *d.Signal
	} else if d.Code != nil {
		e.Code = *d.Code
	}
	return e
}

// Producer identifies the process that made an event.
type Producer struct {
	Service  string `json:"service"`
	Version  string `json:"version"`
	Instance string `json:"instance_id"`
}

// Subject is what an event is about. Its sequence counts per subject.
type Subject struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

// Trace is the W3C trace context.
type Trace struct {
	Parent string  `json:"traceparent"`
	State  *string `json:"tracestate"`
}

// Envelope is version 2.0 of the platform's event envelope.
type Envelope struct {
	Version       string          `json:"envelope_version"`
	ID            string          `json:"event_id"`
	Type          Type            `json:"event_type"`
	SchemaVersion string          `json:"schema_version"`
	Tenant        string          `json:"tenant_id"`
	OccurredAt    string          `json:"occurred_at"`
	PublishedAt   string          `json:"published_at,omitempty"`
	Producer      Producer        `json:"producer"`
	Subject       Subject         `json:"subject"`
	Sequence      string          `json:"aggregate_sequence"`
	Correlation   string          `json:"correlation_id"`
	Causation     string          `json:"causation_id"`
	Trace         Trace           `json:"trace_context"`
	Class         string          `json:"data_classification"`
	Data          json.RawMessage `json:"data"`
}

// Stamp is the form of times in envelopes.
func Stamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

// Origin is what the events of one run or workspace have in common.
type Origin struct{ Tenant, Correlation, Traceparent string }

// Seal puts an event into an envelope. PublishedAt is set by the relay.
func Seal(p Producer, o Origin, s Subject, id string, seq int64, at time.Time, t Type, data json.RawMessage) Envelope {
	class, version := "c2", "1.0"
	switch t {
	case WorkspaceFileChanged:
		class = "c3"
	case OutputRecorded, ArtifactCreated:
		class = "c3" // The digest of a short output says what the output was to anybody who tries.
	case ProcessStarted:
		class, version = "c3", "1.1"
	case ProcessExited:
		version = "1.2"
	}
	return Envelope{
		Version: "2.0", ID: id, Type: t, SchemaVersion: version, Tenant: o.Tenant, OccurredAt: Stamp(at), Producer: p,
		Subject: s, Sequence: strconv.FormatInt(seq, 10), Correlation: o.Correlation, Causation: o.Correlation,
		Trace: Trace{Parent: o.Traceparent}, Class: class, Data: data,
	}
}
