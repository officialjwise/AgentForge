package supervisor

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/redact"
)

// input is what a worker wants, or the news that its connection has ended.
type input struct {
	request
	parent bool // It is the worker that started this supervisor.
	ended  bool
}

type supervisor struct {
	hooks   Hooks
	order   Order
	journal *journal
	inputs  chan input
	out     *outputs
	began   time.Duration // When the gate opened, by the clock of the limit.
	feed    *os.File      // Where the program's input is written. Nil if it has none.

	mu      sync.Mutex
	state   State
	changed chan struct{} // Closed and replaced with every change.
	talking sync.WaitGroup
}

// supervise is the whole life of a supervisor. Its folder is the working directory. The exit code is for
// people only: a worker reads the record.
func supervise(hooks Hooks) int {
	// Another program that is started like this by hand has no socket here.
	if _, err := unix.GetsockoptInt(0, unix.SOL_SOCKET, unix.SO_TYPE); err != nil {
		fmt.Fprintln(os.Stderr, "only a worker starts a supervisor")
		return 2
	}
	// Before anything else, so that nothing can be started that still has them.
	if hooks.Files == "" {
		hooks.Files = "/dev/fd"
	}
	closing := closeInherited(hooks.Files)
	// The end of a session or of the machine sends these to everybody. The program gets its own and ends,
	// and that is worth recording. They are caught and not ignored, since the program would inherit that.
	signal.Notify(make(chan os.Signal, 1), syscall.SIGHUP, syscall.SIGINT, syscall.SIGTERM)
	if err := adopt(); err != nil {
		fmt.Fprintln(os.Stderr, "orphans cannot be adopted:", err)
		return 1
	}
	if hooks.Clock == nil {
		hooks.Clock = systemClock{}
	}
	if err := (&supervisor{hooks: hooks, inputs: make(chan input), changed: make(chan struct{})}).work(closing); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

// closeInherited closes every file that this process was given beyond its three: the connection to the worker,
// an output that leads nowhere, and the file for what goes wrong. Whoever started the worker can have left
// files open in it, and they are handed on to everything that is started from there. The program could use
// them, and a supervisor would hold them for as long as its program runs, also without a worker. Closing is
// therefore better than only not handing them on. What the system or Go has opened for this process itself
// stays: it has a mark that no file keeps when a program starts.
func closeInherited(list string) error {
	folder, err := os.Open(list)
	if err != nil {
		return err
	}
	defer folder.Close()
	names, err := folder.Readdirnames(-1)
	if err != nil {
		return err
	}
	for _, name := range names {
		number, err := strconv.Atoi(name)
		if err != nil {
			return fmt.Errorf("%q is not the number of a file", name)
		}
		if number <= 2 {
			continue
		}
		// One that is not open any more, or has the mark, was not handed on.
		if flags, err := unix.FcntlInt(uintptr(number), unix.F_GETFD, 0); err != nil || flags&unix.FD_CLOEXEC != 0 {
			continue
		}
		if err := unix.Close(number); err != nil {
			return err
		}
	}
	return nil
}

func (s *supervisor) work(closing error) error {
	if err := unix.SetNonblock(0, true); err != nil { // Or it knows no deadline.
		return err
	}
	parent := os.NewFile(0, "worker")
	from := reading(parent)
	parent.SetReadDeadline(time.Now().Add(answerWithin))
	var first request
	if err := from.next(&first, maxOrder); err != nil {
		return fmt.Errorf("no order came: %w", err)
	}
	parent.SetReadDeadline(time.Time{})
	if first.Order == nil || first.Order.Protocol != protocol {
		return errors.New("the worker speaks another version")
	}
	s.order = *first.Order
	if closing != nil {
		closing = fmt.Errorf("the files that were handed on cannot be closed: %w", closing)
		json.NewEncoder(parent).Encode(State{
			Protocol: protocol, Run: s.order.Run, Attempt: s.order.Attempt, Phase: NotStarted, Reason: closing.Error(),
		})
		return closing
	}

	s.hooks.at("before_lock")
	lock, err := takeLock(".")
	if err != nil {
		return err
	}
	defer lock.Close() // The end of the process does the same.
	journal, empty, err := openJournal(".", s.order.Run, s.order.Attempt)
	if err != nil {
		return err
	}
	s.journal = journal
	if !empty {
		return errors.New("this attempt was given up or had a supervisor before")
	}
	listener, err := net.Listen("unix", socketFile)
	if err != nil {
		return err
	}
	s.talk(parent, from, true)
	go s.listen(listener)
	err = s.attempt()
	// Whoever is connected still gets the last state. After that the closed lock says the same.
	listener.Close()
	done := make(chan struct{})
	go func() { s.talking.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
	}
	return err
}

func (s *supervisor) listen(listener net.Listener) {
	for {
		c, err := listener.Accept()
		if err != nil {
			return
		}
		s.talk(c, reading(c), false)
	}
}

// talk sends the state to a worker whenever it changes, and takes what it wants.
func (s *supervisor) talk(c io.ReadWriteCloser, from *messages, parent bool) {
	go func() {
		for {
			var r request
			err := from.next(&r, maxMessage)
			s.inputs <- input{request: r, parent: parent, ended: err != nil}
			if err != nil {
				return
			}
		}
	}()
	s.talking.Go(func() {
		defer c.Close()
		encoder := json.NewEncoder(c)
		for {
			state, changed := s.now()
			if state.Phase != "" {
				if err := encoder.Encode(state); err != nil || state.final() {
					return
				}
				time.Sleep(5 * time.Millisecond) // Fast output makes one message and not thousands.
			}
			<-changed
		}
	})
}

// now returns the state and what will tell of the next change.
func (s *supervisor) now() (State, <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.state
	state.Protocol, state.Run, state.Attempt = protocol, s.order.Run, s.order.Attempt
	if s.out != nil && !state.final() {
		state.Stdout, state.Stderr = s.out.state()
	}
	return state, s.changed
}

func (s *supervisor) change(f func(*State)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.state)
	close(s.changed)
	s.changed = make(chan struct{})
}

// notStarted records that nothing has run, and that nothing will.
func (s *supervisor) notStarted(why error) error {
	err := s.journal.write(record{Type: recordNotStarted, Reason: why.Error()}, true)
	s.drainInputs()
	s.change(func(st *State) { st.Phase, st.Reason = NotStarted, why.Error() })
	return errors.Join(why, err)
}

// drainInputs lets the readers go on when nobody listens to them any more.
func (s *supervisor) drainInputs() {
	go func() {
		for range s.inputs {
		}
	}()
}

// attempt starts the program and stays with it to its result.
func (s *supervisor) attempt() error {
	child, err := s.place()
	if err != nil {
		return s.notStarted(err)
	}
	opened, err := s.open(child)
	if err == nil {
		return s.watch(child)
	}
	child.close()
	if opened {
		// It may be the program by now. This is the end of it, and nobody can say what it did.
		s.endAll(child.PID)
	} else {
		syscall.Kill(child.PID, syscall.SIGKILL)
	}
	if _, _, reaped := reap(child.PID); opened || reaped != nil {
		return errors.Join(err, reaped)
	}
	return s.notStarted(err)
}

// waiting is the child at the gate, with our ends of what connects us.
type waiting struct {
	Child
	gate   *os.File // What it reads.
	answer *os.File // Where it reports that it could not become the program.
	end    func() error
}

func (w *waiting) close() {
	w.gate.Close()
	w.answer.Close()
}

// place starts the child, which waits.
func (s *supervisor) place() (w *waiting, err error) {
	path, err := self()
	if err != nil {
		return nil, err
	}
	var mine, theirs []*os.File // Ends of pipes.
	defer func() {
		for _, f := range theirs {
			f.Close()
		}
		if err != nil {
			for _, f := range mine {
				f.Close()
			}
		}
	}()
	// The child gets the reading end of the first one and the writing ends of the others.
	for i := range 4 {
		r, w, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		if i == 0 {
			r, w = w, r
		}
		mine, theirs = append(mine, r), append(theirs, w)
	}
	var stdin *os.File
	if len(s.order.Input) > 0 {
		if stdin, s.feed, err = os.Pipe(); err != nil { // Not a file, which could stay behind.
			return nil, err
		}
	} else if stdin, err = os.Open(os.DevNull); err != nil {
		return nil, err
	}
	theirs = append(theirs, stdin)
	gate, stdout, stderr, answer := theirs[0], theirs[1], theirs[2], theirs[3]

	out := &outputs{budget: newBudget(s.order.OutputLimit, s.order.StreamLimit), changed: func() { s.change(func(*State) {}) }}
	out.pipes = [2]*os.File{mine[1], mine[2]}
	for i, name := range Streams {
		if out.clean[i], err = redact.New(s.order.Secrets); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return nil, err
		}
		out.files[i] = f // It closes with the process if nothing starts.
	}
	pid, err := syscall.ForkExec(path, []string{path, gateArgument}, &syscall.ProcAttr{
		Dir: s.order.Dir, Env: []string{},
		Files: []uintptr{stdin.Fd(), stdout.Fd(), stderr.Fd(), gate.Fd(), answer.Fd()},
		Sys:   &syscall.SysProcAttr{Setpgid: true},
	})
	if err != nil {
		return nil, fmt.Errorf("the program cannot be started in its folder: %w", err)
	}
	w = &waiting{gate: mine[0], answer: mine[3]}
	if w.Child, err = identify(pid); err == nil {
		w.end, err = watchEnd(pid)
	}
	if err != nil {
		syscall.Kill(pid, syscall.SIGKILL)
		_, _, reaped := reap(pid)
		return nil, errors.Join(err, reaped)
	}
	s.mu.Lock()
	s.out = out
	s.mu.Unlock()
	return w, nil
}

// open lets the child become the program, once the worker has written down which one it is. With an error,
// opened says whether the program may have run all the same.
func (s *supervisor) open(w *waiting) (opened bool, err error) {
	s.hooks.at("before_child")
	if err := s.journal.write(record{Type: recordChild, Child: &w.Child}, false); err != nil {
		return false, err
	}
	s.hooks.at("after_child")
	s.change(func(st *State) { st.Phase, st.Child = Placed, w.Child })
	late := time.After(answerWithin)
	for allowed := false; !allowed; {
		select {
		case in := <-s.inputs:
			if in.parent && (in.ended || in.Stop != "") {
				return false, errors.New("the worker did not let the program start")
			}
			allowed = in.parent && in.Go
		case <-late:
			return false, errors.New("the worker gave no word")
		}
	}
	// From this line on the program may have run, whatever happens to us.
	if err := s.journal.write(record{Type: recordOpen}, false); err != nil {
		return false, err
	}
	s.hooks.at("before_gate")
	s.began = s.hooks.Clock.Now()
	if err := json.NewEncoder(w.gate).Encode(become{Program: s.order.Program, Argv: s.order.Argv, Env: s.order.Env}); err != nil {
		return false, fmt.Errorf("the child at the gate is gone: %w", err) // It got no whole message.
	}
	w.gate.Close()
	w.answer.SetReadDeadline(time.Now().Add(answerWithin))
	answer, err := io.ReadAll(io.LimitReader(w.answer, 16))
	if err != nil {
		return true, err
	}
	w.answer.Close()
	if len(answer) > 0 {
		number, _ := strconv.Atoi(string(answer))
		return false, fmt.Errorf("the program cannot be started: %w", syscall.Errno(number))
	}
	return true, nil
}

// watch stays with the program until nothing of its group is left, and records how it ended.
func (s *supervisor) watch(w *waiting) error {
	clock, began := s.hooks.Clock, s.began
	for i := range s.out.pipes {
		s.out.reading.Go(func() { s.out.read(i) })
	}
	if s.feed != nil {
		// Nobody waits for this. A program need not read what it was given.
		go func() {
			s.feed.Write(s.order.Input)
			s.feed.Close()
		}()
	}
	s.change(func(st *State) { st.Phase = Running })
	s.hooks.at("running")

	ended := make(chan error, 1)
	go func() { ended <- w.end() }()
	orphans := make(chan os.Signal, 1)
	signal.Notify(orphans, syscall.SIGCHLD)
	defer signal.Stop(orphans)
	stop := &stopping{s: s, pid: w.PID, cause: domain.BySelf}
	limit := began + s.order.Timeout
	var lost error
	for running := true; running; {
		now := clock.Now()
		if now >= limit {
			stop.gently(domain.ByTimeout, now)
		}
		stop.look(now)
		// The clock of the system can run on while this waits, so it never waits for long.
		pause := lookEvery
		for _, next := range []time.Duration{limit, stop.kill} {
			if next > now {
				pause = min(pause, next-now)
			}
		}
		select {
		case lost = <-ended:
			running = false
		case in := <-s.inputs:
			switch in.Stop {
			case domain.Graceful:
				stop.gently(domain.ByCancel, clock.Now())
			case domain.Terminate:
				stop.now()
			}
		case <-time.After(pause):
			// A program that runs for long can leave many orphans, and each keeps its number until then.
			select {
			case <-orphans:
				reapAdopted(w.PID)
			default:
			}
		}
	}
	s.drainInputs()
	if lost != nil {
		// Nobody can say when the program ends. Without that there is no result that is true.
		signalGroup(w.PID, syscall.SIGKILL)
		s.endAll(w.PID)
		return fmt.Errorf("the program cannot be watched: %w", lost)
	}
	result := Result{Cause: stop.cause, Code: -1, DurationMS: (clock.Now() - began).Milliseconds(), EndedAt: time.Now().UTC()}
	s.hooks.at("program_ended")
	result.Unseen = !s.endAll(w.PID) || !SeesAll
	status, used, err := reap(w.PID)
	if err != nil {
		return err
	}
	result.Usage = &Usage{
		User: time.Duration(used.Utime.Nano()), System: time.Duration(used.Stime.Nano()), MaxRSS: used.Maxrss * rssUnit,
		CoreDumped: status.CoreDump(),
	}
	if status.Signaled() {
		result.Signal = signalName(status.Signal())
	} else {
		result.Code = status.ExitStatus()
	}
	held, err := s.out.finish()
	if err != nil {
		return err
	}
	result.OutputHeld = held
	result.Stdout, result.Stderr = s.out.state()
	s.hooks.at("before_result")
	if err := s.journal.write(record{Type: recordResult, Child: &w.Child, Result: &result}, true); err != nil {
		return err
	}
	s.hooks.at("after_result")
	s.change(func(st *State) {
		st.Phase, st.Result, st.Stdout, st.Stderr = Ended, &result, result.Stdout, result.Stderr
	})
	return nil
}

// endAll kills everything that the program has started and that can be found: its group, and whatever this
// process has adopted. The program itself is not reaped, so the number of the group belongs to it and no
// signal can reach somebody else. The same holds for the adopted ones, which nobody else reaps. What an
// adopted one has started is adopted in turn when it ends. This goes on for as long as anything is left,
// and returns false if the system does not say.
func (s *supervisor) endAll(program int) bool {
	failures := 0
	for pause := time.Millisecond; ; pause = min(2*pause, time.Second) {
		left, err := group(program)
		if s.hooks.Search != nil {
			err = errors.Join(err, s.hooks.Search())
		}
		if err != nil || len(left) > 0 {
			syscall.Kill(-program, syscall.SIGKILL)
		}
		orphans, wrong := reapAdopted(program)
		for _, pid := range orphans {
			syscall.Kill(pid, syscall.SIGKILL)
		}
		if err = errors.Join(err, wrong); err != nil {
			failures++
		} else if len(left)+len(orphans) == 0 {
			return true
		}
		if failures > 10 {
			return false
		}
		time.Sleep(pause)
	}
}

// reapAdopted reaps the adopted ones that have ended and returns the others.
func reapAdopted(program int) (living []int, err error) {
	living, ended, err := adopted(program)
	for _, pid := range ended {
		if _, _, wrong := reap(pid); wrong != nil {
			err = errors.Join(err, wrong)
		}
	}
	return living, err
}

// stopping ends a program: a word, a time of grace and then force.
type stopping struct {
	s     *supervisor
	pid   int
	cause domain.StopCause
	kill  time.Duration // When the grace is over. 0 if nobody asked.
}

// gently asks the group to end. Only the first reason counts.
func (p *stopping) gently(cause domain.StopCause, now time.Duration) {
	if p.cause != domain.BySelf {
		return
	}
	p.note(cause)
	p.kill = max(now+p.s.order.Grace, 1)
	signalGroup(p.pid, syscall.SIGTERM)
}

// look kills the group when the time of grace is over.
func (p *stopping) look(now time.Duration) {
	if p.kill == 0 || now < p.kill {
		return
	}
	if p.cause == domain.ByCancel {
		p.note(domain.ByKill)
	}
	p.kill = 0
	signalGroup(p.pid, syscall.SIGKILL)
}

func (p *stopping) now() {
	if p.cause != domain.ByTimeout && p.cause != domain.ByKill {
		p.note(domain.ByKill)
	}
	p.kill = 0
	signalGroup(p.pid, syscall.SIGKILL)
}

// note writes the cause down before the signal goes out, so that a result that is lost later still has it.
func (p *stopping) note(cause domain.StopCause) {
	p.cause = cause
	// If this cannot be written, the program is stopped all the same.
	p.s.journal.write(record{Type: recordStopping, Cause: cause}, false)
	p.s.change(func(st *State) { st.Cause = cause })
}
