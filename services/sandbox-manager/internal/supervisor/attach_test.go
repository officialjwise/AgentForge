package supervisor

import (
	"encoding/json"
	"errors"
	"math/rand/v2"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"testing/synctest"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
)

// attached takes a program up again, as a worker does after its restart.
func attached(t *testing.T, s *started, past Past, o exec.Observer) (exec.Process, bool, error) {
	t.Helper()
	p, living, err := Attach(exec.Spec{Run: testRun, Attempt: testAttempt, Folder: s.dir, StreamLimit: 16 << 20}, s.child, past, o)
	if err == nil {
		t.Cleanup(func() { p.Stop(domain.Terminate); p.Wait() })
	}
	return p, living, err
}

const waits = "echo before; while [ ! -e go ]; do sleep 0.02; done; echo after"

// at is a place for the program, so that the test can let it go on.
func at(t *testing.T, script string) (Order, func()) {
	t.Helper()
	o := shell(script)
	o.Dir = t.TempDir()
	return o, func() { must(t, os.WriteFile(filepath.Join(o.Dir, "go"), nil, 0o600)) }
}

func TestAttach(t *testing.T) {
	for name, c := range map[string]struct {
		folder string
		living bool
	}{
		"it still runs": {"a", true}, "it has ended": {"a", false},
		// Longer than an address of a socket may be.
		"a long path": {strings.Repeat("long", 40), true},
	} {
		t.Run(name, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), c.folder)
			must(t, os.Mkdir(dir, 0o700))
			order, goOn := at(t, waits)
			s := start(t, dir, order)
			until(t, "the first output", func() bool { return s.output(stdoutFile) == "before\n" })
			s.link.conn.Close() // The worker is gone.
			if !c.living {
				goOn()
				<-s.exited
			}
			o := observer()
			o.text[stdoutFile] = "bef" // The worker before has passed on so much.
			p, living, err := attached(t, s, Past{Offset: [2]int64{3}}, o)
			if err != nil || living != c.living {
				t.Fatal(living, err)
			}
			if living {
				goOn()
			}
			if e, err := p.Wait(); err != nil || e.Code != 0 || e.Cause != domain.BySelf {
				t.Errorf("%+v %v", e, err)
			}
			if got := o.get(stdoutFile); got != "before\nafter\n" || o.broken {
				t.Errorf("%q, broken %v", got, o.broken)
			}
		})
	}
	if left, _ := filepath.Glob("/tmp/forge-*/d"); len(left) != 0 {
		t.Errorf("the short way is left: %v", left)
	}
}

// What was passed on before a restart and what comes after it make the whole output, wherever the cut is.
func TestAttachAtAnyPosition(t *testing.T) {
	s := start(t, t.TempDir(), shell("i=0; while [ $i -lt 40000 ]; do echo line $i; i=$((i+1)); done"))
	s.end()
	whole := s.output(stdoutFile)
	for range 100 {
		cut := rand.IntN(len(whole) + 1)
		o := observer()
		o.text[stdoutFile] = whole[:cut]
		p, _, err := attached(t, s, Past{Offset: [2]int64{int64(cut)}}, o)
		must(t, err)
		if _, err := p.Wait(); err != nil || o.get(stdoutFile) != whole || o.broken {
			t.Fatalf("cut at %d: %d of %d bytes, broken %v, %v", cut, len(o.get(stdoutFile)), len(whole), o.broken, err)
		}
	}
}

func TestStopAfterAttach(t *testing.T) {
	s := start(t, t.TempDir(), shell("trap 'exit 0' TERM; echo ready; while :; do sleep 0.02; done"))
	until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
	s.link.conn.Close()
	p, living, err := attached(t, s, Past{}, observer())
	if err != nil || !living {
		t.Fatal(living, err)
	}
	p.Stop(domain.Graceful)
	if e, err := p.Wait(); err != nil || e.Cause != domain.ByCancel {
		t.Errorf("%+v %v", e, err)
	}
}

// Each of the comparisons on its own. A result, or a living program, counts only if it is this one, and what
// is not this one stays alone.
func TestAttachToAnother(t *testing.T) {
	order, goOn := at(t, waits)
	s := start(t, t.TempDir(), order)
	s.link.conn.Close()
	changes := map[string]func(*exec.Spec, *Child){
		"run":     func(x *exec.Spec, _ *Child) { x.Run = "run_other" },
		"attempt": func(x *exec.Spec, _ *Child) { x.Attempt = "att_other" },
		"boot":    func(_ *exec.Spec, c *Child) { c.Boot = "another" },
		"number":  func(_ *exec.Spec, c *Child) { c.PID++ },
		"start":   func(_ *exec.Spec, c *Child) { c.Start += "1" },
		"session": func(_ *exec.Spec, c *Child) { c.Session++ },
	}
	wrong := func(when string) {
		for what, change := range changes {
			spec, child := exec.Spec{Run: testRun, Attempt: testAttempt, Folder: s.dir}, s.child
			change(&spec, &child)
			if p, _, err := Attach(spec, child, Past{}, observer()); !errors.Is(err, exec.ErrUnknown) || p != nil {
				t.Errorf("%s, another %s: %v", when, what, err)
			}
		}
	}
	wrong("while it runs")
	if !alive(s.child.PID) {
		t.Fatal("a worker that looks for another program has ended this one")
	}
	goOn()
	<-s.exited
	wrong("after its end")
	if p, _, err := attached(t, s, Past{}, observer()); err != nil {
		t.Errorf("the right one: %v", err)
	} else if e, err := p.Wait(); err != nil || e.Code != 0 {
		t.Errorf("the right one: %+v %v", e, err)
	}
}

// A worker that was built anew can meet a supervisor of another version. It understands nothing of what that
// one says, so it neither believes it nor ends its program.
func TestAttachToAnotherVersion(t *testing.T) {
	dir := t.TempDir()
	s := start(t, dir, shell("exec sleep 600"))
	s.link.conn.Close()
	t.Chdir(dir) // The address of a socket is short.
	must(t, os.Remove(socketFile))
	listener, err := net.Listen("unix", socketFile)
	must(t, err)
	defer listener.Close()
	go func() {
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}
			json.NewEncoder(c).Encode(State{
				Protocol: protocol + 1, Run: testRun, Attempt: testAttempt, Phase: Ended, Child: s.child,
				Result: &Result{Cause: domain.BySelf},
			})
			c.Close()
		}
	}()
	if p, _, err := attached(t, s, Past{}, observer()); !errors.Is(err, exec.ErrUnknown) || p != nil {
		t.Errorf("another version was believed: %v", err)
	}
	if !alive(s.child.PID) {
		t.Error("the program of another version was ended")
	}
}

// The worker dies after it has written the child down and before it says that the gate may open.
func TestAttachBeforeTheGate(t *testing.T) {
	ran := filepath.Join(t.TempDir(), "ran")
	s := launched(t, t.TempDir(), shell("touch "+ran))
	s.child = s.reach(Placed).Child
	s.link.conn.Close()
	if _, _, err := attached(t, s, Past{}, observer()); err == nil || errors.Is(err, exec.ErrUnknown) {
		t.Errorf("it is certain that nothing ran: %v", err)
	}
	<-s.exited
	if exists(ran) {
		t.Error("the program ran")
	}
}

// Without a supervisor and without a result nobody knows how the program ended. What is left of it is ended.
func TestAttachWithoutSupervisor(t *testing.T) {
	for _, half := range []bool{false, true} {
		dir := t.TempDir()
		s := start(t, dir, shell("exec sleep 600"))
		must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
		<-s.exited
		if half { // As if the machine had lost the end of the last line.
			f, err := os.OpenFile(filepath.Join(dir, recordFile), os.O_APPEND|os.O_WRONLY, 0)
			must(t, err)
			_, err = f.WriteString(`{"protocol":2,"type":"result","run":"run_test","attempt":"att_test","result":{"code":0`)
			must(t, errors.Join(err, f.Close()))
		}
		if _, _, err := attached(t, s, Past{}, observer()); !errors.Is(err, exec.ErrUnknown) {
			t.Errorf("half a record %v: %v", half, err)
		}
		until(t, "the end of the program", func() bool { return !alive(s.child.PID) })
	}
}

// A result counts only if it speaks of this very process, even in the record of this attempt.
func TestResultOfAnotherProcess(t *testing.T) {
	dir := t.TempDir()
	s := start(t, dir, shell("exec sleep 600"))
	must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
	<-s.exited
	other := s.child
	other.Start += "1"
	j, _, err := openJournal(dir, testRun, testAttempt)
	must(t, err)
	must(t, errors.Join(j.write(record{Type: recordResult, Child: &other, Result: &Result{Cause: domain.BySelf}}, false), j.file.Close()))
	if _, _, err := attached(t, s, Past{}, observer()); !errors.Is(err, exec.ErrUnknown) {
		t.Errorf("the result of another process was believed: %v", err)
	}
}

// Whatever a worker heard before its restart about the time limit is not said again.
func TestAttachDuringTheGrace(t *testing.T) {
	order := shell("trap '' TERM; echo ready; while :; do sleep 0.02; done")
	order.Timeout, order.Grace = 300*time.Millisecond, 2*time.Second
	for _, said := range []bool{false, true} {
		dir := t.TempDir()
		s := start(t, dir, order)
		until(t, "the time is over", func() bool {
			f, _ := ReadRecord(dir, testRun, testAttempt)
			return f.Stopping == domain.ByTimeout
		})
		s.link.conn.Close()
		o := observer()
		p, _, err := attached(t, s, Past{Stopping: said}, o)
		must(t, err)
		e, err := p.Wait()
		if err != nil || e.Cause != domain.ByTimeout || len(o.stopping) == 0 != said {
			t.Errorf("said before: %v, now: %v, %+v %v", said, o.stopping, e, err)
		}
	}
}

// Something in the place of the supervisor can say for ever that the start is not decided. The worker looks at
// all its attempts before it does anything else, so each has to come to an end.
func TestNeverDecided(t *testing.T) {
	for name, talks := range map[string]time.Duration{"it goes on": time.Hour, "it falls silent": answerWithin + 5*time.Second} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				mine, theirs := net.Pipe()
				var saying sync.WaitGroup
				defer saying.Wait() // The time of this test stands still when it returns.
				defer mine.Close()
				began := time.Now()
				saying.Go(func() {
					for time.Since(began) < talks && json.NewEncoder(theirs).Encode(State{Protocol: protocol, Phase: Placed}) == nil {
						time.Sleep(time.Second)
					}
				})
				defer theirs.Close()
				_, err := (&link{conn: mine, from: reading(mine)}).decided()
				if took := time.Since(began); err == nil || took > 2*answerWithin {
					t.Errorf("after %v: %v", took, err)
				}
			})
		})
	}
}

// A state that is too long, or that no program can end in, is as good as none.
func TestStateThatCannotBe(t *testing.T) {
	good := State{Protocol: protocol, Phase: Ended, Result: &Result{Cause: domain.BySelf}}
	long, odd := good, good
	long.Reason = strings.Repeat("x", maxMessage)
	odd.Result = &Result{Cause: "luck"}
	for name, c := range map[string]struct {
		state State
		ok    bool
	}{"good": {good, true}, "too long": {long, false}, "no such cause": {odd, false}} {
		mine, theirs := net.Pipe()
		go func() {
			json.NewEncoder(theirs).Encode(c.state)
			theirs.Close()
		}()
		_, err := (&link{conn: mine, from: reading(mine)}).next(answerWithin)
		mine.Close()
		if (err == nil) != c.ok || name == "too long" && !errors.Is(err, errTooLong) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// The limit counts for each message, and not for all of them together.
func TestManyMessages(t *testing.T) {
	const one = `{"stop":"graceful"}` + "\n"
	from := reading(strings.NewReader(strings.Repeat(one, 1000)))
	for i := range 1000 {
		var r request
		if err := from.next(&r, 2*int64(len(one))); err != nil || r.Stop != domain.Graceful {
			t.Fatalf("message %d: %+v %v", i, r, err)
		}
	}
}

// The record says how much of the output is kept, and the program can write there. The worker never passes on
// more than a supervisor keeps, however large the file is.
func TestMoreThanIsEverKept(t *testing.T) {
	const limit, claimed = 100_000, 1 << 20
	dir := t.TempDir()
	child := Child{PID: 7, Start: "1", Session: 6, Boot: "b"}
	j, _, err := openJournal(dir, testRun, testAttempt)
	must(t, err)
	must(t, errors.Join(
		j.write(record{Type: recordChild, Child: &child}, false),
		j.write(record{Type: recordResult, Child: &child, Result: &Result{
			Cause: domain.BySelf, Stdout: Stream{Produced: claimed, Kept: claimed},
		}}, false),
		j.file.Close(),
		os.WriteFile(filepath.Join(dir, stdoutFile), nil, 0o600),
		os.Truncate(filepath.Join(dir, stdoutFile), claimed),
		os.WriteFile(filepath.Join(dir, stderrFile), nil, 0o600),
	))
	o := observer()
	p, living, err := Attach(exec.Spec{Run: testRun, Attempt: testAttempt, Folder: dir, StreamLimit: limit}, child, Past{}, o)
	if err != nil || living {
		t.Fatal(living, err)
	}
	e, err := p.Wait()
	if got := len(o.get(stdoutFile)); err != nil || got != limit || o.truncated[stdoutFile] != 1 || o.broken || !e.OutputTruncated {
		t.Errorf("%d bytes, cut %d times, broken %v, %+v %v", got, o.truncated[stdoutFile], o.broken, e, err)
	}
}

// If less of the output is there than the record says, the end of the run says that some is missing.
func TestLessThanWasKept(t *testing.T) {
	const claimed, there = 100, 10
	dir := t.TempDir()
	child := Child{PID: 7, Start: "1", Session: 6, Boot: "b"}
	j, _, err := openJournal(dir, testRun, testAttempt)
	must(t, err)
	must(t, errors.Join(
		j.write(record{Type: recordChild, Child: &child}, false),
		j.write(record{Type: recordResult, Child: &child, Result: &Result{
			Cause: domain.BySelf, Stdout: Stream{Produced: claimed, Kept: claimed},
		}}, false),
		j.file.Close(),
		os.WriteFile(filepath.Join(dir, stdoutFile), make([]byte, there), 0o600),
		os.WriteFile(filepath.Join(dir, stderrFile), nil, 0o600),
	))
	o := observer()
	p, living, err := Attach(exec.Spec{Run: testRun, Attempt: testAttempt, Folder: dir, StreamLimit: claimed}, child, Past{}, o)
	if err != nil || living {
		t.Fatal(living, err)
	}
	if e, err := p.Wait(); err != nil || !e.OutputTruncated || o.truncated[stdoutFile] != 1 {
		t.Errorf("cut %d times, %+v %v", o.truncated[stdoutFile], e, err)
	}
}

// Details that cannot be are left out. The broker would refuse them, and the end of the program with them.
func TestDetailsThatCannotBe(t *testing.T) {
	now := time.Now()
	for name, c := range map[string]struct {
		result Result
		kept   bool
	}{
		"possible":        {Result{Usage: &Usage{MaxRSS: 1}, EndedAt: now}, true},
		"negative memory": {Result{Usage: &Usage{MaxRSS: -1}, EndedAt: now}, false},
		"negative time":   {Result{Usage: &Usage{User: -time.Second}, EndedAt: now}, false},
		"no end":          {Result{Usage: &Usage{}}, false},
	} {
		dir := t.TempDir()
		child := Child{PID: 7, Start: "1", Session: 6, Boot: "b"}
		c.result.Cause, c.result.Code = domain.BySelf, 3
		j, _, err := openJournal(dir, testRun, testAttempt)
		must(t, err)
		must(t, errors.Join(
			j.write(record{Type: recordChild, Child: &child}, false),
			j.write(record{Type: recordResult, Child: &child, Result: &c.result}, false),
			j.file.Close(),
			os.WriteFile(filepath.Join(dir, stdoutFile), nil, 0o600),
			os.WriteFile(filepath.Join(dir, stderrFile), nil, 0o600),
		))
		p, living, err := Attach(exec.Spec{Run: testRun, Attempt: testAttempt, Folder: dir, StreamLimit: 1}, child, Past{}, observer())
		if err != nil || living {
			t.Fatal(name, living, err)
		}
		if e, err := p.Wait(); err != nil || e.Code != 3 || (e.Details != nil) != c.kept {
			t.Errorf("%s: %+v %v", name, e, err)
		}
	}
}
