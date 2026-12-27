package exec

import (
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

type seen struct {
	mu        sync.Mutex
	text      map[string]string
	parts     int
	truncated bool
	stopping  []domain.StopCause
	broken    bool
}

func (s *seen) Output(stream string, offset uint64, content []byte, truncated bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.broken = s.broken || offset != uint64(len(s.text[stream])) || len(content) > chunkSize
	s.text[stream] += string(content)
	s.parts++
	s.truncated = s.truncated || truncated
}

func (s *seen) Stopping(cause domain.StopCause) { s.stopping = append(s.stopping, cause) }

func (s *seen) get(stream string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.text[stream]
}

// start runs a shell script. The shell is the program here, named by the test.
func start(t *testing.T, script string, change func(*Spec)) (Process, *seen) {
	t.Helper()
	spec := Spec{
		Program: "/bin/sh", Argv: []string{"sh", "-c", script}, Dir: t.TempDir(), Env: []string{"PATH=/usr/bin:/bin", "NAME=value"},
		Timeout: 20 * time.Second, Grace: 5 * time.Second, OutputLimit: 1 << 20,
	}
	if change != nil {
		change(&spec)
	}
	s := &seen{text: map[string]string{}}
	p, err := Basic{}.Start(spec, s)
	if err != nil {
		t.Fatal(err)
	}
	return p, s
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for range 500 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("never happened: " + what)
}

func TestExitAndOutput(t *testing.T) {
	p, s := start(t, "echo out; echo err >&2; exit 3", nil)
	if e := p.Wait(); e.Code != 3 || e.Signal != "" || e.Cause != domain.BySelf || e.Result() != domain.Failed || e.OutputTruncated {
		t.Errorf("%+v", e)
	}
	if s.text["stdout"] != "out\n" || s.text["stderr"] != "err\n" || s.broken {
		t.Errorf("%q", s.text)
	}
	p, _ = start(t, "true", nil)
	if e := p.Wait(); e.Result() != domain.Succeeded {
		t.Errorf("%+v", e)
	}
	p, _ = start(t, "kill -SEGV $$", nil)
	if e := p.Wait(); e.Signal != "SIGSEGV" || e.Cause != domain.BySelf || e.Result() != domain.Failed {
		t.Errorf("%+v", e)
	}
	if _, err := (Basic{}).Start(Spec{Program: "/does/not/exist", Argv: []string{"x"}}, s); err == nil {
		t.Error("a missing program was started")
	}
}

// Nothing of the worker's environment reaches the process (4A-F16).
func TestEnvironmentIsExplicit(t *testing.T) {
	t.Setenv("AGENTFORGE_SECRET", "do not leak")
	p, s := start(t, "/usr/bin/env", nil)
	p.Wait()
	if out := s.text["stdout"]; strings.Contains(out, "AGENTFORGE_SECRET") || !strings.Contains(out, "NAME=value") || strings.Contains(out, "HOME=") {
		t.Errorf("%q", out)
	}
	p, s = start(t, "/usr/bin/env", func(s *Spec) { s.Env = nil })
	p.Wait()
	if strings.Contains(s.text["stdout"], "AGENTFORGE_SECRET") {
		t.Error("an empty environment means the worker's")
	}
}

func TestOutputLimitAndParts(t *testing.T) {
	p, s := start(t, "head -c 300000 /dev/zero; echo done >&2", func(s *Spec) { s.OutputLimit = 200000 })
	if e := p.Wait(); !e.OutputTruncated || e.Code != 0 {
		t.Errorf("%+v", e)
	}
	if n := len(s.text["stdout"]) + len(s.text["stderr"]); n != 200000 || !s.truncated || s.parts < 3 || s.broken {
		t.Errorf("%d bytes in %d parts", n, s.parts)
	}
	// Output arrives while the process runs.
	p, s = start(t, "echo early; sleep 10", nil)
	until(t, "early output", func() bool { return s.get("stdout") == "early\n" })
	p.Stop(domain.Terminate)
	p.Wait()
}

func TestStop(t *testing.T) {
	stubborn := "trap '' TERM; echo ready; while :; do sleep 0.05; done"
	willing := "trap 'exit 0' TERM; echo ready; while :; do sleep 0.05; done"
	for name, c := range map[string]struct {
		script string
		change func(*Spec)
		stop   []domain.CancelMode
		cause  domain.StopCause
		result domain.Result
	}{
		"graceful":                   {willing, nil, []domain.CancelMode{domain.Graceful, domain.Graceful}, domain.ByCancel, domain.Cancelled},
		"graceful, not willing":      {stubborn, func(s *Spec) { s.Grace = 100 * time.Millisecond }, []domain.CancelMode{domain.Graceful}, domain.ByKill, domain.Killed},
		"terminate":                  {willing, nil, []domain.CancelMode{domain.Terminate}, domain.ByKill, domain.Killed},
		"terminate ends the grace":   {stubborn, nil, []domain.CancelMode{domain.Graceful, domain.Terminate}, domain.ByKill, domain.Killed},
		"timeout":                    {willing, func(s *Spec) { s.Timeout = 300 * time.Millisecond }, nil, domain.ByTimeout, domain.TimedOut},
		"timeout, killed afterwards": {stubborn, func(s *Spec) { s.Timeout, s.Grace = 300*time.Millisecond, 100*time.Millisecond }, nil, domain.ByTimeout, domain.TimedOut},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			p, s := start(t, c.script, c.change)
			until(t, "ready", func() bool { return s.get("stdout") != "" })
			for _, mode := range c.stop {
				p.Stop(mode)
			}
			begin := time.Now()
			if e := p.Wait(); e.Cause != c.cause || e.Result() != c.result || time.Since(begin) > 4*time.Second {
				t.Errorf("%+v after %s", e, time.Since(begin))
			}
			if told := len(s.stopping) == 1; told != (c.cause == domain.ByTimeout) {
				t.Errorf("stopping: %v", s.stopping)
			}
			before := p.Wait()
			p.Stop(domain.Terminate)
			if p.Wait() != before {
				t.Error("a stop after the end changed the result")
			}
		})
	}
}

// A child that keeps the pipe open does not keep the attempt open, and ends with the group.
func TestChildrenOfTheGroupEnd(t *testing.T) {
	p, s := start(t, "sleep 60 & echo $!", nil)
	begin := time.Now()
	if e := p.Wait(); e.Result() != domain.Succeeded || time.Since(begin) > 5*time.Second {
		t.Errorf("%+v after %s", e, time.Since(begin))
	}
	child, err := strconv.Atoi(strings.TrimSpace(s.text["stdout"]))
	if err != nil {
		t.Fatal(err)
	}
	until(t, "the end of the child", func() bool { return syscall.Kill(child, 0) != nil })
}

// A process that leaves the group is beyond this executor (4B). It must not keep the attempt open.
func TestLeavingTheGroup(t *testing.T) {
	p, s := start(t, `perl -MPOSIX -e 'exit if fork; setsid(); print "$$\n"; $|=1; print ""; sleep 60'; sleep 0.3`, nil)
	begin := time.Now()
	e := p.Wait()
	child, err := strconv.Atoi(strings.TrimSpace(s.text["stdout"]))
	if err != nil {
		t.Fatalf("%q", s.text)
	}
	defer syscall.Kill(child, syscall.SIGKILL)
	if e.Result() != domain.Succeeded || time.Since(begin) > drainFor+3*time.Second {
		t.Errorf("%+v after %s", e, time.Since(begin))
	}
	if syscall.Kill(child, 0) != nil {
		t.Error("it ended after all: update the statement of the package")
	}
}
