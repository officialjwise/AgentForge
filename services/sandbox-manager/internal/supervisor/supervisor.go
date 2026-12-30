// Package supervisor runs the program of one attempt beside the worker, so that the worker can die and
// the program still has its time limit, its output and its result.
//
// The worker starts the supervisor, which is the same binary with another argument. The supervisor
// starts a child that waits at a gate, and the child becomes the program only after the worker has
// written down how to recognize it. If either of them dies before that, nothing has run.
//
// It gives no isolation. The program has every right of the user, so it can also kill its supervisor or
// write into its folder. What is here protects against crashes and mistakes, not against such a program.
package supervisor

import (
	"os"
	"regexp"
	"sync/atomic"
	"time"

	"golang.org/x/sys/unix"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// The arguments that make a process of this binary a supervisor or the child at the gate.
const (
	superviseArgument = "supervise"
	gateArgument      = "gate"
)

// protocol is raised with every change of the messages or records. A worker that was built anew can meet
// a supervisor from before.
const protocol = 2

// The files in the folder of an attempt.
const (
	lockFile   = "lock"   // Held for as long as the supervisor lives.
	recordFile = "record" // What happened, one line each.
	socketFile = "s"      // For a worker that comes back. The name is short, since addresses are.
	errorsFile = "errors" // What the supervisor itself says when it breaks.
	stdoutFile = "stdout"
	stderrFile = "stderr"
)

// Streams are the outputs, by the names of their files.
var Streams = [2]string{stdoutFile, stderrFile}

const (
	// lookEvery is how often the clock is read. A timer of the system does not count its sleep.
	lookEvery = 250 * time.Millisecond
	// drainFor is how long output is still read after the end of the program. Something that left its
	// group may hold it open for ever.
	drainFor = 2 * time.Second
	// answerWithin is how long the supervisor waits for the worker's word, and the other way round.
	answerWithin = 15 * time.Second
	// maxOrder is the most that an order can need, and maxMessage the most of any other message.
	maxOrder   = 16 << 20
	maxMessage = 64 << 10
)

// Hooks let a test decide when something happens. The programs that are delivered have none.
type Hooks struct {
	// Clock replaces the clock of the time limit.
	Clock Clock
	// Point is called at places where a test wants to stop the supervisor.
	Point func(name string)
	// Files replaces the folder in which the system lists the open files of a process.
	Files string
	// Search makes the search for what a program has left fail.
	Search func() error
}

func (h Hooks) at(point string) {
	if h.Point != nil {
		h.Point(point)
	}
}

// able is set when this program can be a supervisor.
var able atomic.Bool

// Handle does the work of a supervisor or of the child at the gate if this process was started as one,
// and does not return then. Every program with a local backend calls it before anything else. Without it
// nothing can be started: a program that does not know the arguments would do its own work again.
func Handle() { HandleWith(Hooks{}) }

// Able says whether this program has called Handle, so that it can start programs.
func Able() bool { return able.Load() }

// HandleWith is Handle for test programs.
func HandleWith(h Hooks) {
	able.Store(true)
	if len(os.Args) != 2 {
		return
	}
	switch os.Args[1] {
	case superviseArgument:
		os.Exit(supervise(h))
	case gateArgument:
		os.Exit(gate())
	}
}

// Order is what a supervisor is to do. It comes over a socket and not as arguments, which every other
// program of the machine could read.
type Order struct {
	Protocol int    `json:"protocol"`
	Run      string `json:"run"`
	Attempt  string `json:"attempt"`

	Program string   `json:"program"`
	Argv    []string `json:"argv"`
	Dir     string   `json:"dir"`
	Env     []string `json:"env"`
	Input   []byte   `json:"input,omitempty"` // Like the secrets below, it is in no file and in no message back.

	Timeout time.Duration `json:"timeout_ns"`
	Grace   time.Duration `json:"grace_ns"`
	// OutputLimit counts both outputs together, StreamLimit each of them.
	OutputLimit int64 `json:"output_limit"`
	StreamLimit int64 `json:"stream_limit"`
	// Secrets are values that must not be in the output. They are in no file and in no message back.
	Secrets [][]byte `json:"secrets,omitempty"`
}

// request is what a worker sends. The first one of the worker that started the supervisor has the order.
type request struct {
	Order *Order            `json:"order,omitempty"`
	Go    bool              `json:"go,omitempty"` // The child is written down, so the gate may open.
	Stop  domain.CancelMode `json:"stop,omitempty"`
}

// Phase is how far an attempt has come.
type Phase string

const (
	Placed     Phase = "placed"      // The child waits at the gate.
	Running    Phase = "running"     // It has become the program.
	Ended      Phase = "ended"       // There is a result.
	NotStarted Phase = "not_started" // The program did not run and never will.
)

// State is what a supervisor sends, always the whole of it.
type State struct {
	Protocol int    `json:"protocol"`
	Run      string `json:"run"`
	Attempt  string `json:"attempt"`

	Phase  Phase            `json:"phase"`
	Child  Child            `json:"child"`
	Cause  domain.StopCause `json:"cause,omitempty"` // Set once the program is being stopped.
	Stdout Stream           `json:"stdout"`
	Stderr Stream           `json:"stderr"`
	Result *Result          `json:"result,omitempty"`
	// Reason says in words why the program did not start.
	Reason string `json:"reason,omitempty"`
}

func (s State) final() bool { return s.Phase == Ended || s.Phase == NotStarted }

// Child is the process at the gate, which is later the program.
type Child = domain.Child

// Stream is what became of one output.
type Stream struct {
	Produced int64 `json:"produced"`
	// Kept counts what is on disk, after secrets were taken out.
	Kept int64 `json:"kept"`
	// Redacted counts the secrets that were taken out.
	Redacted int64 `json:"redacted,omitempty"`
	// Cut says what ended the keeping. It is empty if everything was kept.
	Cut Cut `json:"cut,omitempty"`
}

// Cut is a reason why output is not kept.
type Cut string

const (
	CutByStream Cut = "stream" // The limit of this output.
	CutByRun    Cut = "run"    // The limit of both outputs together.
	CutByDisk   Cut = "disk"   // It could not be written.
)

// Result is how the program ended.
type Result struct {
	Code       int              `json:"code"` // -1 if a signal ended it.
	Signal     string           `json:"signal"`
	Cause      domain.StopCause `json:"cause"`
	DurationMS int64            `json:"duration_ms"`
	EndedAt    time.Time        `json:"ended_at"`
	Stdout     Stream           `json:"stdout"`
	Stderr     Stream           `json:"stderr"`
	// OutputHeld says that something still had an output open after the end of the group.
	OutputHeld bool `json:"output_held,omitempty"`
	// Unseen says that something may be left that nobody can see: a child that left the group on a system
	// without adoption, or anything at all if the system did not answer.
	Unseen bool   `json:"unseen,omitempty"`
	Usage  *Usage `json:"usage"`
}

// Usage is what the system counted for the program and the children that it has waited for. The child at the
// gate is the same process, so its start is part of this.
type Usage struct {
	User       time.Duration `json:"user_ns"`
	System     time.Duration `json:"system_ns"`
	MaxRSS     int64         `json:"max_rss_bytes"` // Of the largest one.
	CoreDumped bool          `json:"core_dumped"`
}

var signalText = regexp.MustCompile(`^SIG[A-Z0-9]{1,16}$`)

// sound says whether a program can have ended like this. A result comes from a file or a socket that the
// program can reach too, and nothing that others could not store may go further.
func (r *Result) sound() bool {
	switch r.Cause {
	case domain.BySelf, domain.ByCancel, domain.ByTimeout, domain.ByKill:
	default:
		return false
	}
	ended := r.Signal == "" && r.Code >= 0 && r.Code <= 255 || r.Code == -1 && signalText.MatchString(r.Signal)
	return ended && r.DurationMS >= 0
}

// Clock counts from some moment on. It has to count the sleep of the machine and must not follow the
// time of day.
type Clock interface{ Now() time.Duration }

type systemClock struct{}

func (systemClock) Now() time.Duration {
	var t unix.Timespec
	if err := unix.ClockGettime(clockID, &t); err != nil {
		panic(err) // Without a clock there is no time limit, so nothing may go on.
	}
	return time.Duration(t.Nano())
}
