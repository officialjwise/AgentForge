package supervisor

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	osexec "os/exec"
	"os/signal"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// This test program is also the supervisor, the child at the gate and the program that they run. A test
// controls a supervisor through files in its folder, since nothing else reaches it.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == "helper" {
		helper(os.Args[2:])
		return
	}
	hooks := Hooks{Point: point}
	if _, err := os.Stat(clockFile); err == nil {
		hooks.Clock = fileClock{}
	}
	if _, err := os.Stat(noListFile); err == nil {
		hooks.Files = "/does/not/exist"
	}
	if _, err := os.Stat(noSearchFile); err == nil {
		hooks.Search = func() error { return errors.New("made up: the system does not say") }
	}
	HandleWith(hooks)
	os.Exit(m.Run())
}

const clockFile = "test-clock"

// With this file in its folder, a supervisor cannot find out which files it has open.
const noListFile = "test-no-list"

// With this file in its folder, a supervisor cannot find out what its program has left.
const noSearchFile = "test-no-search"

// fileClock stands still until the test writes another number of milliseconds.
type fileClock struct{}

func (fileClock) Now() time.Duration {
	content, err := os.ReadFile(clockFile)
	if err != nil {
		panic(err)
	}
	n, err := strconv.Atoi(string(content))
	if err != nil {
		panic(err)
	}
	return time.Duration(n) * time.Millisecond
}

func setClock(t *testing.T, dir string, at time.Duration) {
	t.Helper()
	// Replaced as a whole, or the supervisor could read half of it.
	next := filepath.Join(dir, clockFile+".new")
	must(t, os.WriteFile(next, []byte(strconv.Itoa(int(at.Milliseconds()))), 0o600))
	must(t, os.Rename(next, filepath.Join(dir, clockFile)))
}

// point stops the supervisor where the test asked for it, and says that it is there.
func point(name string) {
	if _, err := os.Stat("hold-" + name); err != nil {
		return
	}
	os.WriteFile("at-"+name, nil, 0o600)
	for {
		if _, err := os.Stat("hold-" + name); err != nil {
			return
		}
		time.Sleep(time.Millisecond)
	}
}

func hold(t *testing.T, dir, name string) {
	t.Helper()
	must(t, os.WriteFile(filepath.Join(dir, "hold-"+name), nil, 0o600))
}

func release(t *testing.T, dir, name string) {
	t.Helper()
	must(t, os.Remove(filepath.Join(dir, "hold-"+name)))
}

func reached(t *testing.T, dir, name string) {
	t.Helper()
	until(t, "the supervisor reaches "+name, func() bool { return exists(filepath.Join(dir, "at-"+name)) })
}

// helper is what the tests run as a program.
func helper(args []string) {
	switch args[0] {
	case "rights":
		// Whether this process may still gain rights, as Linux says it.
		status, _ := os.ReadFile("/proc/self/status")
		for line := range strings.Lines(string(status)) {
			if strings.HasPrefix(line, "NoNewPrivs:") {
				fmt.Print(strings.Fields(line)[1])
			}
		}
	case "files":
		// The numbers of all open files that it was given. Those that it has opened itself, such as the
		// queue for its network or the CPU limit of its control group, close when a program starts. One
		// that was handed on cannot have that mark, or it would not have survived the start of this one.
		for i := range 1024 {
			flags, err := unix.FcntlInt(uintptr(i), unix.F_GETFD, 0)
			if err != nil {
				continue
			}
			var s unix.Stat_t
			unix.Fstat(i, &s)
			if flags&unix.FD_CLOEXEC == 0 {
				fmt.Printf("%d:%o\n", i, s.Mode&unix.S_IFMT)
				continue
			}
			target, _ := os.Readlink(fmt.Sprintf("/proc/self/fd/%d", i)) // Only Linux says it.
			fmt.Fprintf(os.Stderr, "%d:%o %s\n", i, s.Mode&unix.S_IFMT, target)
		}
	case "group":
		heard := make(chan os.Signal, 1)
		signal.Notify(heard, syscall.SIGUSR1)
		signalGroup(0, syscall.SIGUSR1)
		select {
		case <-heard:
			fmt.Print("the own group")
		case <-time.After(time.Second):
			fmt.Print("nobody")
		}
	case "leave":
		// The program itself goes into the group of its supervisor.
		if err := syscall.Setpgid(0, os.Getppid()); err != nil {
			panic(err)
		}
		fmt.Println("ready")
		time.Sleep(time.Minute)
	case "escape":
		// So many descendants, one below the other. Each has a session of its own and keeps the output open.
		if n, _ := strconv.Atoi(args[1]); n > 0 {
			attr := &os.ProcAttr{Files: []*os.File{nil, os.Stdout, os.Stderr}, Sys: &syscall.SysProcAttr{Setsid: true}}
			p, err := os.StartProcess(os.Args[0], []string{os.Args[0], "helper", "escape", strconv.Itoa(n - 1), "stay"}, attr)
			if err != nil {
				panic(err)
			}
			fmt.Println(p.Pid)
		}
		if len(args) > 2 {
			time.Sleep(time.Minute)
		}
	}
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for range 2000 {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("never happened: " + what)
}

func alive(pid int) bool { return syscall.Kill(pid, 0) == nil }

const (
	testRun     = "run_test"
	testAttempt = "att_test"
)

// started is an attempt that a test plays the worker of.
type started struct {
	t      *testing.T
	dir    string
	link   *link
	exited <-chan struct{}
	child  Child
}

func shell(script string) Order {
	return Order{
		Run: testRun, Attempt: testAttempt, Program: "/bin/sh", Argv: []string{"sh", "-c", script}, Dir: "/",
		Env: []string{"PATH=/usr/bin:/bin"}, Timeout: time.Minute, Grace: 5 * time.Second, OutputLimit: 32 << 20, StreamLimit: 16 << 20,
	}
}

func this(t *testing.T, args ...string) Order {
	t.Helper()
	path, err := os.Executable()
	must(t, err)
	o := shell("")
	o.Program, o.Argv = path, append([]string{path, "helper"}, args...)
	return o
}

// launched gives an order and stops before the gate.
func launched(t *testing.T, dir string, order Order) *started {
	t.Helper()
	l, exited, err := launch(dir, order)
	must(t, err)
	t.Cleanup(func() {
		l.conn.Close()
		if f, err := ReadRecord(dir, testRun, testAttempt); err == nil && f.Child != nil && f.Result == nil {
			End(*f.Child, 5*time.Second)
		}
	})
	return &started{t: t, dir: dir, link: l, exited: exited}
}

// open waits for the child and lets the gate open.
func (s *started) open() State {
	s.t.Helper()
	st, err := s.link.next(answerWithin)
	must(s.t, err)
	if st.Phase != Placed {
		s.t.Fatalf("%+v", st)
	}
	s.child = st.Child
	must(s.t, s.link.send(request{Go: true}))
	return s.reach(Running, NotStarted, Ended)
}

func (s *started) reach(phases ...Phase) State {
	s.t.Helper()
	for {
		st, err := s.link.next(30 * time.Second)
		must(s.t, err)
		if slices.Contains(phases, st.Phase) {
			return st
		}
	}
}

func (s *started) stop(mode domain.CancelMode) {
	s.t.Helper()
	must(s.t, s.link.send(request{Stop: mode}))
}

// end waits for the end and compares what was sent with what is on disk.
func (s *started) end() Result {
	s.t.Helper()
	st := s.reach(Ended, NotStarted)
	if st.Result == nil {
		s.t.Fatalf("%+v", st)
	}
	<-s.exited
	f, err := ReadRecord(s.dir, testRun, testAttempt)
	must(s.t, err)
	if f.Result == nil || !reflect.DeepEqual(f.Result, st.Result) || !f.ResultOf.Same(s.child) {
		s.t.Errorf("on disk: %+v, sent: %+v", f, st)
	}
	lock, err := takeLock(s.dir)
	must(s.t, err)
	lock.Close()
	return *st.Result
}

func (s *started) output(name string) string {
	s.t.Helper()
	content, err := os.ReadFile(filepath.Join(s.dir, name))
	must(s.t, err)
	return string(content)
}

func start(t *testing.T, dir string, order Order) *started {
	t.Helper()
	s := launched(t, dir, order)
	if st := s.open(); st.Phase == NotStarted {
		t.Fatalf("%+v", st)
	}
	return s
}

func TestResultAndOutput(t *testing.T) {
	s := start(t, t.TempDir(), shell("echo out; echo err >&2; exit 3"))
	r := s.end()
	if r.Code != 3 || r.Signal != "" || r.Cause != domain.BySelf || r.OutputHeld || r.Unseen == SeesAll {
		t.Errorf("%+v", r)
	}
	if s.output(stdoutFile) != "out\n" || s.output(stderrFile) != "err\n" || r.Stdout != (Stream{Produced: 4, Kept: 4}) {
		t.Errorf("%q %q %+v", s.output(stdoutFile), s.output(stderrFile), r)
	}
	if problems := s.output(errorsFile); problems != "" {
		t.Errorf("the supervisor complains: %s", problems)
	}
	if r := start(t, t.TempDir(), shell("kill -SEGV $$")).end(); r.Signal != "SIGSEGV" || r.Code != -1 || r.Cause != domain.BySelf {
		t.Errorf("%+v", r)
	}
}

// If the system does not say what the program has left, the supervisor gives up after some tries, and the
// result says that something may be left. On macOS it says so in any case, so only Linux shows the difference.
func TestSearchThatFails(t *testing.T) {
	dir := t.TempDir()
	must(t, os.WriteFile(filepath.Join(dir, noSearchFile), nil, 0o600))
	if r := start(t, dir, shell("echo out")).end(); r.Code != 0 || r.Cause != domain.BySelf || !r.Unseen {
		t.Errorf("%+v", r)
	}
}

// The program gets three open files, its own environment and nothing else. The lock is not among them, or
// a supervisor would seem to live for as long as its program.
func TestProgramGetsNothingElse(t *testing.T) {
	t.Setenv("AGENTFORGE_SECRET", "canary")
	s := start(t, t.TempDir(), shell("/usr/bin/env"))
	s.end()
	for line := range strings.Lines(s.output(stdoutFile)) {
		// A shell adds these three by itself.
		if name, _, _ := strings.Cut(line, "="); !slices.Contains([]string{"PATH", "PWD", "SHLVL", "_"}, name) {
			t.Errorf("the program got %q", line)
		}
	}
	s = start(t, t.TempDir(), this(t, "files"))
	s.end()
	want := fmt.Sprintf("0:%o\n1:%o\n2:%o\n", unix.S_IFCHR, unix.S_IFIFO, unix.S_IFIFO)
	if got := s.output(stdoutFile); got != want {
		t.Errorf("open files: %q", got)
	}
	t.Logf("opened by the test program itself: %q", s.output(stderrFile))
}

// Whoever started the worker can have left files open in it, here a pipe with a high number and a file with a
// lock. The program gets neither of them, and the supervisor keeps neither: when the worker closes them, the
// pipe ends and the lock is free, although both of them still run.
func TestInheritedFilesAreClosed(t *testing.T) {
	const high = 200
	var ends [2]int
	must(t, unix.Pipe(ends[:]))       // Without the mark that closes them when a program starts,
	must(t, unix.Dup2(ends[1], high)) // and this copy has none either.
	must(t, unix.Close(ends[1]))
	must(t, unix.SetNonblock(ends[0], true)) // Or it knows no deadline.
	mine := os.NewFile(uintptr(ends[0]), "pipe")
	defer mine.Close()
	path := filepath.Join(t.TempDir(), "file")
	file, err := unix.Open(path, unix.O_CREAT|unix.O_RDWR, 0o600)
	must(t, err)
	must(t, unix.Flock(file, unix.LOCK_EX))
	theirs := sync.OnceFunc(func() { unix.Close(high); unix.Close(file) })
	defer theirs()

	s := start(t, t.TempDir(), this(t, "files"))
	s.end()
	for line := range strings.Lines(s.output(stdoutFile)) {
		if number, _, _ := strings.Cut(line, ":"); !slices.Contains([]string{"0", "1", "2"}, number) {
			t.Errorf("the program got %q", line)
		}
	}

	s = start(t, t.TempDir(), shell("exec sleep 600"))
	theirs()
	must(t, mine.SetReadDeadline(time.Now().Add(10*time.Second)))
	if n, err := mine.Read(make([]byte, 1)); n != 0 || err != io.EOF {
		t.Errorf("somebody still has the pipe: %d %v", n, err)
	}
	again, err := os.Open(path)
	must(t, err)
	defer again.Close()
	if err := unix.Flock(int(again.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		t.Errorf("somebody still has the file: %v", err)
	}
	if !alive(s.link.pid) || !alive(s.child.PID) {
		t.Error("they do not run any more, so this shows nothing")
	}
	s.stop(domain.Terminate)
	s.end()
}

// Neither the program nor what it starts can gain rights through a setuid program. macOS has no such switch.
func TestNoNewRights(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("only Linux can forbid it")
	}
	path, err := os.Executable()
	must(t, err)
	for name, o := range map[string]Order{"itself": this(t, "rights"), "through a shell": shell("'" + path + "' helper rights; true")} {
		s := start(t, t.TempDir(), o)
		s.end()
		if got := s.output(stdoutFile); got != "1" {
			t.Errorf("%s: %q", name, got)
		}
	}
}

func TestProgramThatCannotStart(t *testing.T) {
	dir := t.TempDir()
	o := shell("")
	o.Program = "/does/not/exist"
	s := launched(t, dir, o)
	if st := s.open(); st.Phase != NotStarted || !strings.Contains(st.Reason, syscall.ENOENT.Error()) {
		t.Errorf("%+v", st)
	}
	<-s.exited
	if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || !f.NotStarted || f.Result != nil {
		t.Errorf("%+v %v", f, err)
	}
	o = shell("true")
	o.Dir = "/does/not/exist"
	s = launched(t, t.TempDir(), o)
	if st := s.reach(NotStarted, Placed); st.Phase != NotStarted {
		t.Errorf("%+v", st)
	}
}

// Without the word of the worker nothing runs: neither when the worker dies, nor when the supervisor does.
func TestGateStaysClosed(t *testing.T) {
	ran := filepath.Join(t.TempDir(), "ran")
	t.Run("the worker is gone", func(t *testing.T) {
		dir := t.TempDir()
		s := launched(t, dir, shell("touch "+ran))
		st := s.reach(Placed)
		s.link.conn.Close()
		<-s.exited
		if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || !f.NotStarted || f.Opened {
			t.Errorf("%+v %v", f, err)
		}
		if Look(st.Child) != Gone {
			t.Error("the child is left")
		}
	})
	t.Run("the supervisor is gone", func(t *testing.T) {
		for _, where := range []string{"before_child", "after_child"} {
			dir := t.TempDir()
			hold(t, dir, where)
			s := launched(t, dir, shell("touch "+ran))
			reached(t, dir, where)
			children := childrenOf(t, s.link.pid)
			if len(children) != 1 {
				t.Fatalf("%s: children %v", where, children)
			}
			must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
			<-s.exited
			until(t, "the end of the child", func() bool { return !alive(children[0]) })
			if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || f.Opened || f.Result != nil {
				t.Errorf("%s: %+v %v", where, f, err)
			}
		}
	})
	t.Run("another worker says go", func(t *testing.T) {
		dir := t.TempDir()
		s := launched(t, dir, shell("touch "+ran))
		s.reach(Placed)
		other, err := dial(dir)
		must(t, err)
		defer other.conn.Close()
		// Far more than the system holds for a socket. When all of it is sent, the supervisor has read the
		// first ones for certain.
		other.conn.SetWriteDeadline(time.Now().Add(20 * time.Second))
		_, err = other.conn.Write([]byte(strings.Repeat("{\"go\":true}\n", 100_000)))
		must(t, err)
		if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || f.Opened {
			t.Errorf("only the worker that wrote the child down may open the gate: %+v %v", f, err)
		}
		s.link.conn.Close()
		<-s.exited
	})
	if exists(ran) {
		t.Error("the program ran")
	}
}

// childrenOf asks the system, and not our own code.
func childrenOf(t *testing.T, parent int) (pids []int) {
	t.Helper()
	list, err := osexec.Command("/bin/ps", "-axo", "pid=,ppid=").Output()
	must(t, err)
	for line := range strings.Lines(string(list)) {
		if f := strings.Fields(line); len(f) == 2 && f[1] == strconv.Itoa(parent) {
			pid, err := strconv.Atoi(f[0])
			must(t, err)
			pids = append(pids, pid)
		}
	}
	return pids
}

// A supervisor that comes too late finds the mark of a worker, and one that comes twice finds the first.
func TestOnlyOneSupervisor(t *testing.T) {
	ran := filepath.Join(t.TempDir(), "ran")
	dir := t.TempDir()
	hold(t, dir, "before_lock")
	s := launched(t, dir, shell("touch "+ran))
	reached(t, dir, "before_lock")
	if done, err := Abandon(dir, testRun, testAttempt); !done || err != nil {
		t.Fatal(done, err)
	}
	release(t, dir, "before_lock")
	<-s.exited
	if st, err := s.link.next(answerWithin); err == nil {
		t.Errorf("it says %+v", st)
	}
	if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || !f.Abandoned || f.Child != nil {
		t.Errorf("%+v %v", f, err)
	}

	dir = t.TempDir()
	first := start(t, dir, shell("sleep 30"))
	second := launched(t, dir, shell("touch "+ran))
	<-second.exited
	if done, err := Abandon(dir, testRun, testAttempt); done || !errors.Is(err, errHeld) {
		t.Errorf("a living supervisor was given up: %v %v", done, err)
	}
	first.stop(domain.Terminate)
	if r := first.end(); r.Cause != domain.ByKill {
		t.Errorf("%+v", r)
	}
	third := launched(t, dir, shell("touch "+ran))
	<-third.exited
	if exists(ran) {
		t.Error("a second program ran for the same attempt")
	}
}

func TestStop(t *testing.T) {
	const stubborn = "trap '' TERM; echo ready; while :; do sleep 0.05; done"
	const willing = "trap 'exit 0' TERM; echo ready; while :; do sleep 0.05; done"
	for name, c := range map[string]struct {
		script string
		grace  time.Duration
		stop   []domain.CancelMode
		cause  domain.StopCause
	}{
		"graceful":                 {willing, 20 * time.Second, []domain.CancelMode{domain.Graceful, domain.Graceful}, domain.ByCancel},
		"graceful, not willing":    {stubborn, 100 * time.Millisecond, []domain.CancelMode{domain.Graceful}, domain.ByKill},
		"terminate":                {willing, 20 * time.Second, []domain.CancelMode{domain.Terminate}, domain.ByKill},
		"terminate ends the grace": {stubborn, 20 * time.Second, []domain.CancelMode{domain.Graceful, domain.Terminate}, domain.ByKill},
	} {
		t.Run(name, func(t *testing.T) {
			dir, o := t.TempDir(), shell(c.script)
			o.Grace = c.grace
			s := start(t, dir, o)
			until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
			began := time.Now()
			for _, mode := range c.stop {
				s.stop(mode)
			}
			if r := s.end(); r.Cause != c.cause || time.Since(began) > 10*time.Second {
				t.Errorf("%+v after %s", r, time.Since(began))
			}
			if f, _ := ReadRecord(dir, testRun, testAttempt); f.Stopping != c.cause {
				t.Errorf("%+v", f)
			}
		})
	}
}

// A program that leaves its own group is still reached: by a stop, by the time limit, and by a worker that
// finds the supervisor gone.
func TestProgramLeavesItsGroup(t *testing.T) {
	begin := func(t *testing.T) (string, Order, *started) {
		dir, o := t.TempDir(), this(t, "leave")
		setClock(t, dir, time.Hour)
		s := start(t, dir, o)
		until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
		if g, err := syscall.Getpgid(s.child.PID); err != nil || g == s.child.PID {
			t.Fatalf("it is still in its own group: %d %v", g, err)
		}
		return dir, o, s
	}
	for mode, cause := range map[domain.CancelMode]domain.StopCause{domain.Graceful: domain.ByCancel, domain.Terminate: domain.ByKill} {
		t.Run(string(mode), func(t *testing.T) {
			_, _, s := begin(t)
			s.stop(mode)
			if r := s.end(); r.Cause != cause {
				t.Errorf("%+v", r)
			}
		})
	}
	t.Run("time limit", func(t *testing.T) {
		dir, o, s := begin(t)
		setClock(t, dir, time.Hour+2*o.Timeout)
		if r := s.end(); r.Cause != domain.ByTimeout {
			t.Errorf("%+v", r)
		}
	})
	t.Run("without its supervisor", func(t *testing.T) {
		_, _, s := begin(t)
		must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
		<-s.exited
		if Look(s.child) != There {
			t.Fatal("the program is not seen")
		}
		other := s.child
		other.Start += "1"
		if Look(other) == There {
			t.Error("another process with this number is taken for ours")
		}
		if !End(s.child, 5*time.Second) {
			t.Error("the program did not end")
		}
		until(t, "the system reaps it", func() bool { return !alive(s.child.PID) })
	})
}

// The gate opens at the end of the message and not at its last bracket. If the child closed its end before, the
// supervisor would see an error for a program that runs.
func TestGateReadsToTheEnd(t *testing.T) {
	dir := t.TempDir()
	ran := filepath.Join(dir, "ran")
	in, order, err := os.Pipe()
	must(t, err)
	defer order.Close()
	answer, out, err := os.Pipe()
	must(t, err)
	defer answer.Close()
	child := osexec.Command(os.Args[0], gateArgument)
	child.ExtraFiles = []*os.File{in, out}
	must(t, child.Start())
	in.Close()
	out.Close()
	message, err := json.Marshal(become{Program: "/usr/bin/touch", Argv: []string{"touch", ran}, Env: []string{}})
	must(t, err)
	_, err = order.Write(message)
	must(t, err)
	for range 50 {
		time.Sleep(10 * time.Millisecond)
		if _, err := order.WriteString("\n"); err != nil {
			t.Fatalf("the child closed its end before the message was over: %v", err)
		}
	}
	if exists(ran) {
		t.Fatal("the program ran before the message was over")
	}
	must(t, order.Close())
	must(t, child.Wait())
	if !exists(ran) {
		t.Error("the program did not run")
	}
}

// The limit holds without a worker. Nobody but the supervisor is there to keep it: the connection ends
// first, and only then does the clock reach the limit.
func TestTimeLimitWithoutWorker(t *testing.T) {
	for name, script := range map[string]string{
		"willing": "echo ready; exec sleep 600", "not willing": "trap '' TERM; echo ready; while :; do sleep 0.05; done",
	} {
		t.Run(name, func(t *testing.T) {
			dir, o := t.TempDir(), shell(script)
			setClock(t, dir, time.Hour)
			s := start(t, dir, o)
			until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
			s.link.conn.Close()
			// The time of day goes on and the clock of the limit does not, so nothing ends.
			setClock(t, dir, time.Hour+o.Timeout-time.Millisecond)
			time.Sleep(3 * lookEvery)
			if f, err := ReadRecord(dir, testRun, testAttempt); err != nil || f.Stopping != "" || f.Result != nil || !alive(s.child.PID) {
				t.Fatalf("it ended before its limit: %+v %v", f, err)
			}
			// One step over the limit, as after a sleep of the machine.
			setClock(t, dir, time.Hour+2*o.Timeout)
			if name == "not willing" {
				until(t, "the first signal", func() bool {
					f, _ := ReadRecord(dir, testRun, testAttempt)
					return f.Stopping == domain.ByTimeout
				})
				setClock(t, dir, time.Hour+2*o.Timeout+o.Grace)
			}
			<-s.exited
			f, err := ReadRecord(dir, testRun, testAttempt)
			if err != nil || f.Result == nil || f.Result.Cause != domain.ByTimeout || Look(*f.Child) != Gone {
				t.Errorf("%+v %v", f, err)
			}
		})
	}
}

// The clock of the system is connected.
func TestTimeLimitOfTheSystem(t *testing.T) {
	o := shell("sleep 600")
	o.Timeout = 700 * time.Millisecond
	began := time.Now()
	r := start(t, t.TempDir(), o).end()
	if took := time.Since(began); r.Cause != domain.ByTimeout || took < o.Timeout || took > 10*time.Second || r.DurationMS < 700 {
		t.Errorf("%+v after %s", r, took)
	}
}

// Whatever the supervisor has done when it is killed, the record never says more than what is true.
func TestSupervisorKilledAtEachPoint(t *testing.T) {
	for _, c := range []struct {
		point          string
		opened, result bool
	}{
		{"before_gate", true, false}, {"running", true, false}, {"program_ended", true, false},
		{"before_result", true, false}, {"after_result", true, true},
	} {
		t.Run(c.point, func(t *testing.T) {
			dir := t.TempDir()
			hold(t, dir, c.point)
			s := launched(t, dir, shell("true"))
			st, err := s.link.next(answerWithin)
			must(t, err)
			s.child = st.Child
			must(t, s.link.send(request{Go: true}))
			reached(t, dir, c.point)
			must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
			<-s.exited
			// Until the record has the result, nobody may have heard of it.
			for st, err := s.link.next(answerWithin); err == nil; st, err = s.link.next(answerWithin) {
				if st.Result != nil {
					t.Error("the worker heard of a result before it was certain to stay")
				}
			}
			f, err := ReadRecord(dir, testRun, testAttempt)
			if err != nil || f.NotStarted || f.Opened != c.opened || (f.Result != nil) != c.result || !f.Child.Same(s.child) {
				t.Errorf("%+v %v", f, err)
			}
			if lock, err := takeLock(dir); err != nil {
				t.Errorf("the lock of a dead supervisor: %v", err)
			} else {
				lock.Close()
			}
			until(t, "the end of the child", func() bool { return Look(s.child) == Gone })
		})
	}
}

// If only the supervisor dies, the program lives on. Its lock is free all the same, and whoever finds
// that can recognize the group and end it.
func TestProgramOutlivesSupervisor(t *testing.T) {
	dir := t.TempDir()
	s := start(t, dir, shell("sleep 600 & echo ready; exec sleep 600"))
	until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
	must(t, syscall.Kill(s.link.pid, syscall.SIGKILL))
	<-s.exited
	lock, err := takeLock(dir)
	if err != nil {
		t.Fatalf("the program holds the lock of its supervisor: %v", err)
	}
	lock.Close()
	if Look(s.child) != There {
		t.Fatal("the program is not recognized")
	}
	// A process with the same number that is not ours is left alone.
	for what, change := range map[string]func(*Child){
		"start": func(c *Child) { c.Start += "1" }, "session": func(c *Child) { c.Session++ },
	} {
		other := s.child
		change(&other)
		if Look(other) != Unsure || End(other, time.Second) || !alive(s.child.PID) {
			t.Errorf("another %s: taken for ours", what)
		}
	}
	other := s.child
	other.Boot = "another"
	if Look(other) != Gone {
		t.Error("a process from before a restart of the machine cannot be there")
	}
	if !End(s.child, 5*time.Second) {
		t.Error("the group did not end")
	}
	until(t, "the system reaps it", func() bool { return !alive(s.child.PID) })
}

// Everything in the group ends with the program, and before there is a result.
func TestChildrenEnd(t *testing.T) {
	s := start(t, t.TempDir(), shell("(sleep 600 & echo $!; sleep 600) & echo $!; sleep 0.3"))
	if r := s.end(); r.Code != 0 || r.Cause != domain.BySelf || r.OutputHeld {
		t.Errorf("%+v", r)
	}
	pids := strings.Fields(s.output(stdoutFile))
	if len(pids) != 2 {
		t.Fatalf("%q", pids)
	}
	for _, p := range pids {
		pid, err := strconv.Atoi(p)
		must(t, err)
		if alive(pid) {
			// A zombie is not alive, but signal 0 reaches it until the system reaps it.
			until(t, "the end of a child", func() bool { return !alive(pid) })
		}
	}
}

// Descendants that left the group and the session. Linux finds them all, and there is no result before they
// are gone. macOS does not see them: they live on, and the result says that it may be so.
func TestEscape(t *testing.T) {
	const deep = 3
	s := start(t, t.TempDir(), this(t, "escape", strconv.Itoa(deep), "stay"))
	var pids []int
	until(t, "each has reported its child", func() bool {
		pids = nil
		for _, line := range strings.Fields(s.output(stdoutFile)) {
			pid, err := strconv.Atoi(line)
			must(t, err)
			pids = append(pids, pid)
		}
		return len(pids) == deep && strings.HasSuffix(s.output(stdoutFile), "\n")
	})
	for _, pid := range pids {
		defer syscall.Kill(pid, syscall.SIGKILL)
	}
	s.stop(domain.Terminate)
	if r := s.end(); r.Cause != domain.ByKill || r.Unseen == SeesAll || r.OutputHeld == SeesAll {
		t.Errorf("%+v", r)
	}
	for _, pid := range pids {
		if alive(pid) == SeesAll {
			t.Errorf("process %d is alive: %v", pid, !SeesAll)
		}
	}
}

// A program can run for days and leave orphans all the time. They do not pile up.
func TestOrphansAreReaped(t *testing.T) {
	if !SeesAll {
		t.Skip("the first process of the system does it here")
	}
	s := start(t, t.TempDir(), shell("i=0; while [ $i -lt 50 ]; do (true &); i=$((i+1)); done; echo ready; exec sleep 600"))
	until(t, "ready", func() bool { return s.output(stdoutFile) != "" })
	until(t, "only the program is left", func() bool { return len(childrenOf(t, s.link.pid)) == 1 })
	s.stop(domain.Terminate)
	s.end()
}

func TestBudget(t *testing.T) {
	for name, c := range map[string]struct {
		run, stream int64
		writes      []struct{ i, n int64 }
		kept        [2]int64
		cut         [2]Cut
	}{
		"all fits":          {100, 100, []struct{ i, n int64 }{{0, 40}, {1, 40}}, [2]int64{40, 40}, [2]Cut{}},
		"one alone":         {100, 100, []struct{ i, n int64 }{{0, 200}}, [2]int64{75, 0}, [2]Cut{CutByRun}},
		"loud one first":    {100, 100, []struct{ i, n int64 }{{0, 200}, {1, 200}}, [2]int64{75, 25}, [2]Cut{CutByRun, CutByRun}},
		"other one first":   {100, 100, []struct{ i, n int64 }{{1, 200}, {0, 200}}, [2]int64{25, 75}, [2]Cut{CutByRun, CutByRun}},
		"in small parts":    {100, 100, []struct{ i, n int64 }{{0, 30}, {1, 30}, {0, 30}, {1, 30}}, [2]int64{60, 40}, [2]Cut{"", CutByRun}},
		"limit of each":     {100, 20, []struct{ i, n int64 }{{0, 200}, {1, 10}}, [2]int64{20, 10}, [2]Cut{CutByStream, ""}},
		"exactly the limit": {100, 75, []struct{ i, n int64 }{{0, 75}, {1, 25}}, [2]int64{75, 25}, [2]Cut{}},
		"tiny":              {3, 10, []struct{ i, n int64 }{{0, 9}, {1, 9}}, [2]int64{3, 0}, [2]Cut{CutByRun, CutByRun}},
	} {
		b := newBudget(c.run, c.stream)
		var kept [2]int64
		var cuts [2]Cut
		for _, w := range c.writes {
			if cuts[w.i] != "" {
				continue
			}
			var n int64
			n, cuts[w.i] = b.take(int(w.i), kept[w.i], w.n)
			kept[w.i] += n
		}
		if kept != c.kept || cuts != c.cut {
			t.Errorf("%s: kept %v, cut %v", name, kept, cuts)
		}
	}
}

// What exceeds a limit is counted and thrown away. The program does not wait and does not fail.
func TestOutputLimits(t *testing.T) {
	o := shell("head -c 300000 /dev/zero; echo message >&2")
	o.OutputLimit = 200000
	s := start(t, t.TempDir(), o)
	r := s.end()
	if r.Code != 0 || r.Stdout != (Stream{Produced: 300000, Kept: 150000, Cut: CutByRun}) || r.Stderr != (Stream{Produced: 8, Kept: 8}) {
		t.Errorf("%+v", r)
	}
	if len(s.output(stdoutFile)) != 150000 || s.output(stderrFile) != "message\n" {
		t.Errorf("%d bytes, %q", len(s.output(stdoutFile)), s.output(stderrFile))
	}
}

func TestReadRecord(t *testing.T) {
	const child = `{"protocol":2,"type":"child","run":"run_test","attempt":"att_test","child":{"pid":7,"start":"1","session":6,"boot":"b"}}` + "\n"
	const result = `{"protocol":2,"type":"result","run":"run_test","attempt":"att_test","child":{"pid":7,"start":"1","session":6,"boot":"b"},"result":{"code":0,"signal":"","cause":"self","duration_ms":1}}` + "\n"
	for name, c := range map[string]struct {
		content string
		ok      bool
		result  bool
	}{
		"empty":          {"", true, false},
		"whole":          {child + result, true, true},
		"cut off":        {child + result[:len(result)-1], true, false},
		"half a line":    {child + result[:40], true, false},
		"damaged":        {child[:40] + "\n" + result, false, false},
		"another run":    {strings.ReplaceAll(child+result, "run_test", "run_other"), false, false},
		"another try":    {strings.ReplaceAll(child+result, "att_test", "att_other"), false, false},
		"other version":  {strings.ReplaceAll(child+result, `"protocol":2`, `"protocol":1`), false, false},
		"no version":     {strings.ReplaceAll(child+result, `"protocol":2,`, ""), false, false},
		"unknown kind":   {child + `{"protocol":2,"type":"new","run":"run_test","attempt":"att_test"}` + "\n", false, false},
		"no result":      {child + `{"protocol":2,"type":"result","run":"run_test","attempt":"att_test"}` + "\n", false, false},
		"nothing at all": {"\n", false, false},
		"too long":       {child + strings.Repeat("x", maxRecord), false, false},
		"no such cause":  {child + strings.Replace(result, `"self"`, `"luck"`, 1), false, false},
	} {
		dir := t.TempDir()
		must(t, os.WriteFile(filepath.Join(dir, recordFile), []byte(c.content), 0o600))
		f, err := ReadRecord(dir, testRun, testAttempt)
		if (err == nil) != c.ok || (f.Result != nil) != c.result {
			t.Errorf("%s: %+v %v", name, f, err)
		}
	}
	if f, err := ReadRecord(t.TempDir(), testRun, testAttempt); err != nil || f != (Found{}) {
		t.Errorf("no record: %+v %v", f, err)
	}
}

func TestSound(t *testing.T) {
	for _, c := range []struct {
		result Result
		ok     bool
	}{
		{Result{Cause: domain.BySelf}, true}, {Result{Cause: domain.ByKill, Code: 255}, true},
		{Result{Cause: domain.ByTimeout, Code: -1, Signal: "SIGKILL", DurationMS: 1}, true},
		{Result{}, false}, {Result{Cause: "luck"}, false}, {Result{Cause: domain.BySelf, DurationMS: -1}, false},
		{Result{Cause: domain.BySelf, Code: 256}, false}, {Result{Cause: domain.BySelf, Code: -1}, false},
		{Result{Cause: domain.BySelf, Code: 0, Signal: "SIGKILL"}, false},
		{Result{Cause: domain.BySelf, Code: -1, Signal: "killed: 9"}, false},
		{Result{Cause: domain.BySelf, Code: -1, Signal: "SIG" + strings.Repeat("X", 17)}, false},
	} {
		if c.result.sound() != c.ok {
			t.Errorf("%+v: not %v", c.result, c.ok)
		}
	}
	// Whatever ends a program has a name that can be stored, also if the system has no word for it.
	for s := syscall.Signal(1); s <= 64; s++ {
		if r := (Result{Cause: domain.BySelf, Code: -1, Signal: signalName(s)}); !r.sound() {
			t.Errorf("signal %d is called %q", s, r.Signal)
		}
	}
}

// Number 0 would be the own group. What 1 would reach is never tried out: it is every process of the user.
func TestSignalOnlyPrograms(t *testing.T) {
	for pid, ok := range map[int]bool{-1: false, 0: false, 1: false, 2: true} {
		if single(pid) != ok {
			t.Errorf("%d: not %v", pid, ok)
		}
	}
	path, err := os.Executable()
	must(t, err)
	command := osexec.Command(path, "helper", "group")
	command.SysProcAttr = &syscall.SysProcAttr{Setsid: true} // A group that nobody else is in.
	if said, err := command.Output(); err != nil || string(said) != "nobody" {
		t.Errorf("%q %v", said, err)
	}
}

func TestSame(t *testing.T) {
	c := Child{PID: 7, Start: "1", Session: 6, Boot: "b"}
	if !c.Same(c) {
		t.Error("the same one")
	}
	for _, other := range []Child{{PID: 8, Start: "1", Session: 6, Boot: "b"}, {PID: 7, Start: "2", Session: 6, Boot: "b"}, {PID: 7, Start: "1", Session: 5, Boot: "b"}, {PID: 7, Start: "1", Session: 6, Boot: "c"}} {
		if c.Same(other) {
			t.Errorf("%+v is taken for the same", other)
		}
	}
	// What nobody knows is not equal, not even to itself.
	for _, open := range []Child{{}, {PID: 7, Start: "", Session: 6, Boot: "b"}, {PID: 7, Start: "1", Session: 6, Boot: ""}, {PID: 7, Start: "1", Session: 0, Boot: "b"}} {
		if open.Same(open) {
			t.Errorf("%+v is taken for the same", open)
		}
	}
	if BootID() == "" {
		t.Error("the system does not identify its start")
	}
}
