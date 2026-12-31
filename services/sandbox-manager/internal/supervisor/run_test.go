package supervisor

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	osexec "os/exec"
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

// dumps says if this system makes a dump of the memory when the program ends, without any supervisor. That
// depends on its settings, and on the folder, so no test can know it before.
func dumps(t *testing.T, spec exec.Spec) bool {
	t.Helper()
	c := &osexec.Cmd{Path: spec.Program, Args: spec.Argv, Env: spec.Env, Dir: spec.Dir}
	if err := c.Run(); c.ProcessState == nil {
		t.Fatal(err)
	}
	return c.ProcessState.Sys().(syscall.WaitStatus).CoreDump()
}

func TestExecutor(t *testing.T) {
	for text, want := range map[string]domain.Exit{
		"echo out; echo err >&2; exit 3":        {Code: 3, Cause: domain.BySelf},
		"echo out; echo err >&2; kill -SEGV $$": {Code: -1, Signal: "SIGSEGV", Cause: domain.BySelf},
	} {
		s, spec := observer(), script(t, text)
		spec.Dir = t.TempDir() // A dump may be written there.
		p := execute(t, spec, s)
		e, err := p.Wait()
		must(t, err)
		if d := e.Details; d == nil || d.CoreDumped != dumps(t, spec) || d.UserUS+d.SystemUS <= 0 || d.MaxRSS < 1<<18 || d.MaxRSS > 1<<30 ||
			time.Since(d.EndedAt).Abs() > time.Minute || d.Stdout != (domain.StreamTotals{Produced: 4, Kept: 4}) ||
			d.Stderr != d.Stdout || d.OutputHeld || d.Unseen == SeesAll {
			t.Errorf("%s: %+v", text, d)
		}
		e.DurationMS, e.Details = 0, nil
		if e != want {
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

// A program gets its input whole and then its end. One that does not read it is not held up, and neither is
// its supervisor. Nothing of it is on disk.
func TestInput(t *testing.T) {
	input := []byte(strings.Repeat("synthetic input\n", 1<<16)) // More than any pipe holds.
	for name, c := range map[string]struct{ text, want string }{
		"all":         {"wc -c | tr -d ' '", "1048576\n"},
		"a part":      {"head -c 9; echo; exit 0", "synthetic\n"},
		"not at all":  {"echo done", "done\n"},
		"closed soon": {"exec <&-; echo done", "done\n"},
	} {
		s, spec := observer(), script(t, c.text)
		spec.Input = input
		if e, err := execute(t, spec, s).Wait(); err != nil || e.Code != 0 || s.get(stdoutFile) != c.want || s.get(stderrFile) != "" {
			t.Errorf("%s: %+v %v %+v", name, e, err, s)
		}
		files, err := os.ReadDir(spec.Folder)
		must(t, err)
		for _, f := range files {
			if f.Name() == stdoutFile || !f.Type().IsRegular() {
				continue
			}
			content, err := os.ReadFile(filepath.Join(spec.Folder, f.Name()))
			must(t, err)
			if bytes.Contains(content, input[:16]) || bytes.Contains(content, []byte(base64.StdEncoding.EncodeToString(input[:15]))) {
				t.Errorf("%s: the input is in the file %s", name, f.Name())
			}
		}
	}
	s, spec := observer(), script(t, "wc -c | tr -d ' '")
	if _, err := execute(t, spec, s).Wait(); err != nil || s.get(stdoutFile) != "0\n" {
		t.Errorf("without an input: %v %+v", err, s)
	}
}

// A secret is never on disk and never passed on, also if the program writes it in two parts and somebody looks
// in between. Neither is one that the end of the program or the limit cuts off.
func TestSecretsAreTakenOut(t *testing.T) {
	const secret = "made-up-value-one"
	key := "AK" + "IA" + strings.Repeat("Z9", 8) // Of a known format, so nobody has to register it.
	for name, c := range map[string]struct {
		script, before, want string
		limit                int64
		stream               Stream
	}{
		"in two parts": {
			script: "printf 'a made-up-v'; WAIT; echo alue-one b", before: "a ", want: "a [redacted] b\n", stream: Stream{Produced: 22, Kept: 15, Redacted: 1},
		},
		"two of them": {
			script: "echo " + key + "; WAIT; echo " + secret, before: "[redacted]\n", want: "[redacted]\n[redacted]\n",
			stream: Stream{Produced: 39, Kept: 22, Redacted: 2},
		},
		"cut off by the end": {
			script: "echo x; WAIT; printf made-up-val", before: "x\n", want: "x\n[redacted]", stream: Stream{Produced: 13, Kept: 12, Redacted: 1},
		},
		"at the limit": {
			script: "echo x; WAIT; echo " + secret + "; echo more", before: "x\n", want: "x\n[red", limit: 6,
			stream: Stream{Produced: 25, Kept: 6, Redacted: 1, Cut: CutByStream},
		},
	} {
		t.Run(name, func(t *testing.T) {
			spec, s := script(t, strings.ReplaceAll(c.script, "WAIT", "while [ ! -e go ]; do sleep 0.02; done")), observer()
			spec.Dir, spec.Secrets = t.TempDir(), [][]byte{[]byte(secret)}
			if c.limit > 0 {
				spec.StreamLimit = c.limit
			}
			p := execute(t, spec, s)
			until(t, "the first part", func() bool { return s.get(stdoutFile) == c.before })
			must(t, os.WriteFile(filepath.Join(spec.Dir, "go"), nil, 0o600))
			_, err := p.Wait()
			must(t, err)
			kept, err := os.ReadFile(filepath.Join(spec.Folder, stdoutFile))
			must(t, err)
			if s.get(stdoutFile) != c.want || string(kept) != c.want {
				t.Errorf("passed on %q, kept %q", s.get(stdoutFile), kept)
			}
			f, err := ReadRecord(spec.Folder, spec.Run, spec.Attempt)
			must(t, err)
			if f.Result == nil || f.Result.Stdout != c.stream {
				t.Errorf("%+v", f.Result)
			}
			// Nothing else in the folder has it either.
			files, err := os.ReadDir(spec.Folder)
			must(t, err)
			for _, file := range files {
				if content, _ := os.ReadFile(filepath.Join(spec.Folder, file.Name())); strings.Contains(string(content), secret) {
					t.Errorf("the secret is in %s", file.Name())
				}
			}
		})
	}
	t.Run("too short to be recognized", func(t *testing.T) {
		spec := script(t, "echo x >ran")
		spec.Dir, spec.Secrets = t.TempDir(), [][]byte{[]byte("short")}
		if _, err := (Executor{}).Start(spec, observer()); err == nil || errors.Is(err, exec.ErrUnknown) || exists(filepath.Join(spec.Dir, "ran")) {
			t.Errorf("it was started: %v", err)
		}
	})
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
