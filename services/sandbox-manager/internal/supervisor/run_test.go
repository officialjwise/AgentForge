package supervisor

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
)

// seen is an observer that remembers.
type seen struct {
	refuse error // The answer to Placed.

	mu        sync.Mutex
	child     domain.Child
	text      map[string]string
	parts     int
	truncated map[string]int
	stopping  []domain.StopCause
	broken    bool // A gap, a part that is too large or one after the limit.
}

func (s *seen) Placed(c domain.Child) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.child = c
	return s.refuse
}

func (s *seen) Output(stream string, offset uint64, content []byte, truncated bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.broken = s.broken || offset != uint64(len(s.text[stream])) || len(content) > chunkSize || s.truncated[stream] > 0
	s.text[stream] += string(content)
	s.parts++
	if truncated {
		s.truncated[stream]++
	}
}

func (s *seen) Stopping(cause domain.StopCause) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopping = append(s.stopping, cause)
}

func (s *seen) get(stream string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.text[stream]
}

func observer() *seen { return &seen{text: map[string]string{}, truncated: map[string]int{}} }

func script(t *testing.T, text string) exec.Spec {
	t.Helper()
	o := shell(text)
	return exec.Spec{
		Run: o.Run, Attempt: o.Attempt, Folder: t.TempDir(), Program: o.Program, Argv: o.Argv, Dir: o.Dir, Env: o.Env,
		Timeout: o.Timeout, Grace: o.Grace, OutputLimit: o.OutputLimit, StreamLimit: o.StreamLimit,
	}
}

func execute(t *testing.T, spec exec.Spec, s exec.Observer) exec.Process {
	t.Helper()
	p, err := Executor{}.Start(spec, s)
	must(t, err)
	t.Cleanup(func() { p.Stop(domain.Terminate); p.Wait() })
	return p
}

func TestExecutor(t *testing.T) {
	for text, want := range map[string]domain.Exit{
		"echo out; echo err >&2; exit 3":        {Code: 3, Cause: domain.BySelf},
		"echo out; echo err >&2; kill -SEGV $$": {Code: -1, Signal: "SIGSEGV", Cause: domain.BySelf},
	} {
		s := observer()
		p := execute(t, script(t, text), s)
		e, err := p.Wait()
		must(t, err)
		if e.DurationMS = 0; e != want {
			t.Errorf("%s: %+v", text, e)
		}
		if s.get(stdoutFile) != "out\n" || s.get(stderrFile) != "err\n" || s.broken || len(s.truncated) != 0 || len(s.stopping) != 0 {
			t.Errorf("%s: %+v", text, s)
		}
		if !p.Child().Same(s.child) {
			t.Errorf("%+v was written down and %+v ran", s.child, p.Child())
		}
		p.Stop(domain.Terminate) // Too late to change anything.
		if again, err := p.Wait(); err != nil || again.Cause != domain.BySelf {
			t.Errorf("a stop after the end: %+v %v", again, err)
		}
	}
}

// Without a note of the child nothing runs.
func TestNothingRunsUnrecorded(t *testing.T) {
	spec, s := script(t, "echo x >ran"), observer()
	spec.Dir = t.TempDir()
	s.refuse = errors.New("the disk is full")
	if _, err := (Executor{}).Start(spec, s); !errors.Is(err, s.refuse) || errors.Is(err, exec.ErrUnknown) {
		t.Errorf("%v", err)
	}
	until(t, "the supervisor says that nothing ran", func() bool {
		f, err := ReadRecord(spec.Folder, spec.Run, spec.Attempt)
		return err == nil && f.NotStarted
	})
	if exists(filepath.Join(spec.Dir, "ran")) {
		t.Error("the program ran")
	}
}

// A supervisor that cannot say which files it was given starts nothing, and the worker hears why.
func TestNoListOfOpenFiles(t *testing.T) {
	ran := filepath.Join(t.TempDir(), "ran")
	spec := script(t, "touch "+ran)
	must(t, os.WriteFile(filepath.Join(spec.Folder, noListFile), nil, 0o600))
	_, err := Executor{}.Start(spec, observer())
	if err == nil || errors.Is(err, exec.ErrUnknown) || !strings.Contains(err.Error(), "handed on cannot be closed") {
		t.Errorf("it has to say that nothing was started, and why: %v", err)
	}
	if exists(ran) {
		t.Error("the program ran")
	}
}

func TestExecutorCannotStart(t *testing.T) {
	spec := script(t, "")
	spec.Program = "/does/not/exist"
	if _, err := (Executor{}).Start(spec, observer()); err == nil || errors.Is(err, exec.ErrUnknown) {
		t.Errorf("a program that does not exist: %v", err)
	}
	// The same attempt never gets a second supervisor.
	spec.Program = "/bin/sh"
	if _, err := (Executor{}).Start(spec, observer()); err == nil {
		t.Error("an attempt was started twice")
	}
}

func TestOutputInParts(t *testing.T) {
	spec, s := script(t, "head -c 300000 /dev/zero; echo done >&2"), observer()
	spec.OutputLimit = 200000
	e, err := execute(t, spec, s).Wait()
	must(t, err)
	if !e.OutputTruncated || e.Code != 0 {
		t.Errorf("%+v", e)
	}
	if len(s.get(stdoutFile)) != 150000 || s.get(stderrFile) != "done\n" || s.parts < 4 || s.broken {
		t.Errorf("%d and %d bytes in %d parts, broken %v", len(s.get(stdoutFile)), len(s.get(stderrFile)), s.parts, s.broken)
	}
	if s.truncated[stdoutFile] != 1 || s.truncated[stderrFile] != 0 {
		t.Errorf("truncated: %v", s.truncated)
	}
}

// Output arrives while the program runs. It goes on only after the test has seen it.
func TestOutputWhileRunning(t *testing.T) {
	spec, s := script(t, "echo early; while [ ! -e go ]; do sleep 0.02; done; echo late"), observer()
	spec.Dir = t.TempDir()
	p := execute(t, spec, s)
	until(t, "the early output", func() bool { return s.get(stdoutFile) == "early\n" })
	must(t, os.WriteFile(filepath.Join(spec.Dir, "go"), nil, 0o600))
	if e, err := p.Wait(); err != nil || e.Code != 0 || s.get(stdoutFile) != "early\nlate\n" {
		t.Errorf("%+v %v %q", e, err, s.get(stdoutFile))
	}
}

// The observer hears once that the time is over, and never of a stop that somebody asked for.
func TestExecutorStops(t *testing.T) {
	const willing = "trap 'exit 0' TERM; echo ready; while :; do sleep 0.02; done"
	for name, c := range map[string]struct {
		timeout time.Duration
		stop    domain.CancelMode
		cause   domain.StopCause
	}{
		"time limit": {300 * time.Millisecond, "", domain.ByTimeout},
		"graceful":   {time.Minute, domain.Graceful, domain.ByCancel},
		"terminate":  {time.Minute, domain.Terminate, domain.ByKill},
	} {
		spec, s := script(t, willing), observer()
		spec.Timeout = c.timeout
		p := execute(t, spec, s)
		if c.stop != "" {
			until(t, "ready", func() bool { return s.get(stdoutFile) != "" })
			p.Stop(c.stop)
		}
		e, err := p.Wait()
		if err != nil || e.Cause != c.cause {
			t.Errorf("%s: %+v %v", name, e, err)
		}
		if told := len(s.stopping); told != 0 && c.stop != "" || told != 1 && c.stop == "" {
			t.Errorf("%s: %v", name, s.stopping)
		}
	}
}

// If the supervisor is killed, its program is ended and nobody invents a result.
func TestSupervisorKilledUnderWorker(t *testing.T) {
	s := observer()
	p := execute(t, script(t, "echo ready; exec sleep 600"), s)
	until(t, "ready", func() bool { return s.get(stdoutFile) != "" })
	must(t, syscall.Kill(p.(*process).link.pid, syscall.SIGKILL))
	if e, err := p.Wait(); !errors.Is(err, exec.ErrUnknown) || e != (domain.Exit{}) {
		t.Errorf("%+v %v", e, err)
	}
	until(t, "the end of the program", func() bool { return !alive(p.Child().PID) })
}

// A child that leaves the group and its session holds the output open. Where nobody can end it, it must not
// hold the attempt open.
func TestLeavingTheGroup(t *testing.T) {
	order := this(t, "escape", "1")
	spec, s := script(t, ""), observer()
	spec.Program, spec.Argv = order.Program, order.Argv
	p := execute(t, spec, s)
	begin := time.Now()
	e, err := p.Wait()
	must(t, err)
	child, err := strconv.Atoi(strings.TrimSpace(s.get(stdoutFile)))
	must(t, err)
	defer syscall.Kill(child, syscall.SIGKILL)
	if e.Result() != domain.Succeeded || time.Since(begin) > drainFor+10*time.Second {
		t.Errorf("%+v after %s", e, time.Since(begin))
	}
	if alive(child) == SeesAll {
		t.Errorf("alive: %v. The statements about what is ended have to change", !SeesAll)
	}
}
