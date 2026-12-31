// Package exec says what an executor of programs does. The supervisor (package supervisor) is the one
// that is used. Tests put their own in its place.
//
// No executor gives isolation. The program has every right of the user that the worker runs as.
package exec

import (
	"errors"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// DefaultGrace is how long a process has to end after a graceful cancel or its time limit (4B-F07).
const DefaultGrace = 5 * time.Second

// ErrUnknown says that a program may have run and that nobody can say how it ended.
var ErrUnknown = errors.New("nobody can say what became of the program")

// Spec is one process. Every field is needed.
type Spec struct {
	Run, Attempt string
	// Folder belongs to this attempt alone. What happens is recorded there.
	Folder string

	Program string   // An absolute path.
	Argv    []string // Including the name of the program.
	Dir     string
	Env     []string // All of it. Nothing is inherited.
	Input   []byte   // Without one the program finds its input closed.

	Timeout time.Duration
	Grace   time.Duration
	// OutputLimit counts both outputs together, StreamLimit each of them. What exceeds them is dropped,
	// not the process.
	OutputLimit int64
	StreamLimit int64
	// Secrets are values that the output must not show, such as those that the run was given. With one that
	// is too short to be recognized nothing starts.
	Secrets [][]byte
}

// Observer is told what happens. Calls come one at a time and before Wait returns.
type Observer interface {
	// Placed is told which process will become the program, while that still waits. It returns when this is
	// written down, so that a worker that crashes can recognize it later. With an error nothing runs.
	Placed(domain.Child) error
	// Output gets a part of a stream. Truncated marks the last part before a limit.
	Output(stream string, offset uint64, content []byte, truncated bool)
	// Stopping is called when the time is over.
	Stopping(cause domain.StopCause)
}

// Executor starts processes.
type Executor interface {
	// Start returns when the program runs. ErrUnknown means that it may run. After any other error nothing
	// has run and nothing will.
	Start(Spec, Observer) (Process, error)
}

// Process is a running process.
type Process interface {
	Child() domain.Child
	// Stop returns at once. Repeating it changes nothing, except that Terminate ends a grace period.
	Stop(domain.CancelMode)
	// Wait blocks until nothing of the group of the process is left and its output has been passed on.
	// ErrUnknown means that nobody saw how it ended.
	Wait() (domain.Exit, error)
}
