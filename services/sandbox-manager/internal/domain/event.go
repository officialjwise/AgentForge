package domain

import "time"

// ArtifactRef points to stored content. The content itself is never in an event or an answer.
type ArtifactRef struct {
	ID        string `json:"artifact_id"`
	SHA256    string `json:"sha256"`
	Size      uint64 `json:"size_bytes"`
	MediaType string `json:"media_type"`
}

// CancelMode says how a run is stopped (4A-F10).
type CancelMode string

const (
	Graceful  CancelMode = "graceful"  // Signal, wait, then kill.
	Terminate CancelMode = "terminate" // Kill at once.
)

// StopCause says why a process ended.
type StopCause string

const (
	BySelf    StopCause = "self"
	ByCancel  StopCause = "cancelled"
	ByTimeout StopCause = "timed_out"
	ByKill    StopCause = "killed"
)

// Exit is how a process ended. Signal is empty if it ended with a code.
type Exit struct {
	Code            int       `json:"exit_code"`
	Signal          string    `json:"signal"`
	DurationMS      int64     `json:"duration_ms"`
	OutputTruncated bool      `json:"output_truncated"`
	Cause           StopCause `json:"cause"`
}

// Result is the result of a run whose process ended like this.
type Result string

const (
	Succeeded Result = "succeeded"
	Failed    Result = "failed"
	Cancelled Result = "cancelled"
	TimedOut  Result = "timed_out"
	Killed    Result = "killed"
)

// Result follows from the cause, and from the code if the process ended by itself.
func (e Exit) Result() Result {
	switch {
	case e.Cause == ByCancel:
		return Cancelled
	case e.Cause == ByTimeout:
		return TimedOut
	case e.Cause == ByKill:
		return Killed
	case e.Code == 0 && e.Signal == "":
		return Succeeded
	}
	return Failed
}

// EventKind is what happened to an attempt.
type EventKind string

const (
	Prepared        EventKind = "prepared"
	ProcessStarted  EventKind = "process_started"
	OutputRecorded  EventKind = "output_recorded"
	ArtifactCreated EventKind = "artifact_created"
	Stopping        EventKind = "stopping"
	ProcessExited   EventKind = "process_exited"
	NotStarted      EventKind = "not_started"
)

// Last says whether nothing follows this event.
func (k EventKind) Last() bool { return k == ProcessExited || k == NotStarted }

// AttemptEvent is what an adapter reports about an attempt. Source counts from 1 without gaps. The
// fields that belong to the kind are set.
type AttemptEvent struct {
	Source     uint64    `json:"source_seq"`
	OccurredAt time.Time `json:"occurred_at"`
	Kind       EventKind `json:"kind"`
	// Recovered means that the worker has this from the supervisor or the record of a program that an
	// earlier life of the worker started.
	Recovered bool `json:"recovered,omitempty"`

	Process    string       `json:"process_id,omitempty"`
	PID        int64        `json:"os_pid,omitempty"`
	BootID     string       `json:"boot_id,omitempty"`
	Stream     string       `json:"stream,omitempty"`
	Offset     uint64       `json:"byte_offset,omitempty"`
	Length     uint64       `json:"byte_length,omitempty"`
	Truncated  bool         `json:"truncated,omitempty"`
	Artifact   *ArtifactRef `json:"artifact,omitempty"`
	Artifacts  string       `json:"artifact_kind,omitempty"`
	Cause      StopCause    `json:"cause,omitempty"`
	Exit       *Exit        `json:"exit,omitempty"`
	ReasonCode Code         `json:"reason_code,omitempty"`
	Cancelled  bool         `json:"cancelled,omitempty"`
}
