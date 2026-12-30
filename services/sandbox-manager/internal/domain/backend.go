package domain

import "time"

// Kind is the kind of a backend (4A-F01).
type Kind string

const (
	Local          Kind = "local"
	Docker         Kind = "docker"
	RemoteVM       Kind = "remote_vm"
	ManagedSandbox Kind = "managed_sandbox"
	Fake           Kind = "fake"
)

// Registration is what a backend says about itself when it connects. Its name, tenant and kind come
// from the credential of its worker.
type Registration struct {
	Build        string
	JournalID    string
	Capabilities CapabilityReport
	// BootID identifies the present start of the machine. It is empty if the system does not say.
	BootID string
}

// HealthState is healthy, degraded or unavailable (4A-F03).
type HealthState string

const (
	Healthy     HealthState = "healthy"
	Degraded    HealthState = "degraded"
	Unavailable HealthState = "unavailable"
)

// Health is the state of a backend, with codes for what is wrong.
type Health struct {
	State         HealthState `json:"state"`
	ReasonCodes   []string    `json:"reason_codes"`
	LastHeartbeat time.Time   `json:"last_heartbeat_at"`
}

// WorkspaceSpec is what a backend needs to make a workspace. LocalRoot is for the local backend.
type WorkspaceSpec struct {
	ID, Tenant string
	Trust      Trust
	LocalRoot  string
}

// StartRequest starts one attempt. Previous is the attempt that a resume follows.
type StartRequest struct {
	Tenant, Run, Attempt string
	Previous             string
	Token                uint64
	Spec                 RunSpec
	SpecHash             string
	// Input is what Spec names. It is content of a customer and belongs in no file, log or error.
	Input []byte
}

// CancelRequest stops one attempt.
type CancelRequest struct {
	Run, Attempt string
	Token        uint64
	Mode         CancelMode
}

// Phase is what a backend knows about an attempt.
type Phase string

const (
	PhaseUnknown       Phase = "unknown"
	PhasePrepared      Phase = "prepared"
	PhaseRunning       Phase = "running"
	PhaseFinished      Phase = "finished"
	PhaseNotStarted    Phase = "not_started"
	PhaseIndeterminate Phase = "indeterminate"
)

// AttemptStatus answers a query about an attempt.
type AttemptStatus struct {
	Run, Attempt string
	Phase        Phase
	LastSource   uint64
}

// CleanupItem is one thing that a cleanup dealt with. Reason is set for what remains.
type CleanupItem struct {
	Kind   string `json:"kind"`
	Ref    string `json:"ref"`
	Reason string `json:"reason,omitempty"`
}

// CleanupReport says what a cleanup did (4A-F15).
type CleanupReport struct {
	ID          string        `json:"cleanup_id"`
	ScopeType   string        `json:"scope_type"`
	ScopeID     string        `json:"scope_id"`
	Removed     []CleanupItem `json:"removed"`
	Retained    []CleanupItem `json:"retained"`
	Failed      []CleanupItem `json:"failed"`
	CompletedAt time.Time     `json:"completed_at"`
}

// NewCleanupReport starts a report. Its lists are never null.
func NewCleanupReport(scopeType, scopeID string) CleanupReport {
	return CleanupReport{
		ID: NewID(Cleanup), ScopeType: scopeType, ScopeID: scopeID, CompletedAt: time.Now().UTC(),
		Removed: []CleanupItem{}, Retained: []CleanupItem{}, Failed: []CleanupItem{},
	}
}

// Child is the process of an attempt, as it is recognized after a restart of the worker. Its number is
// also that of its group. A number alone proves nothing, since the system gives it out again.
type Child struct {
	PID     int    `json:"pid"`
	Start   string `json:"start"`   // When it began, as the system counts it.
	Session int    `json:"session"` // The number of its supervisor.
	Boot    string `json:"boot"`    // The start of the machine. Empty if the system does not say.
}

// Same says whether two descriptions mean the same process. What nobody knows is not equal.
func (c Child) Same(other Child) bool {
	return c.PID > 0 && c.Start != "" && c.Session > 0 && c.Boot != "" && c == other
}
