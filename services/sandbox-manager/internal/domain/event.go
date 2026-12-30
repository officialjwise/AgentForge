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
	// Details are nil if nobody knows them, for example after a worker of an earlier version.
	Details *ExitDetails `json:"details,omitempty"`
}

// ExitDetails is what else is known about a process that has ended (4B-F11). The times and the memory are those
// of the program and of the children that it has waited for, as the system counted them. They begin before the
// program does, with the few milliseconds and the memory of the runtime's own start of it, so small values say
// little.
type ExitDetails struct {
	CoreDumped bool  `json:"core_dumped"`
	UserUS     int64 `json:"user_cpu_us"`
	SystemUS   int64 `json:"system_cpu_us"`
	// MaxRSS is the largest that any one of them was, and not a sum.
	MaxRSS  int64        `json:"max_rss_bytes"`
	EndedAt time.Time    `json:"ended_at"`
	Stdout  StreamTotals `json:"stdout"`
	Stderr  StreamTotals `json:"stderr"`
	// OutputHeld means that something still had an output open after everything that could be found was ended.
	OutputHeld bool `json:"output_held"`
	// Unseen means that a descendant may be left that nobody can see.
	Unseen bool `json:"descendants_unseen"`
}

// StreamTotals counts one output. What was kept is less than what was produced if a limit was reached, and
// differs from it in length if secrets were taken out.
type StreamTotals struct {
	Produced int64 `json:"produced_bytes"`
	Kept     int64 `json:"kept_bytes"`
	Redacted int64 `json:"redactions"`
}

// Valid says whether the details can be published: a worker may send anything.
func (d *ExitDetails) Valid() bool {
	return !d.EndedAt.IsZero() && min(
		d.UserUS, d.SystemUS, d.MaxRSS, d.Stdout.Produced, d.Stdout.Kept, d.Stdout.Redacted, d.Stderr.Produced, d.Stderr.Kept, d.Stderr.Redacted,
	) >= 0
}

// Program is the file that was started (4B-F15). It was read just before the start, so it says what was found
// and does not prove what ran.
type Program struct {
	// Path is absolute for a program of the machine and relative for one of the workspace.
	Path string `json:"path"`
	// SHA256 is nil if the file could not be read, was too large or changed at that moment.
	SHA256 *string `json:"sha256"`
	// Script is the hash of the script in the mode shell, and nil otherwise.
	Script *string `json:"script_sha256"`
}

// Valid says whether this can be published: a worker may send anything.
func (p *Program) Valid() bool {
	for _, hash := range []*string{p.SHA256, p.Script} {
		if hash != nil && !IsDigest(*hash) {
			return false
		}
	}
	return p.Path != "" && len(p.Path) <= maxPath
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
	Program    *Program     `json:"program,omitempty"` // Nil if it is not known.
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
