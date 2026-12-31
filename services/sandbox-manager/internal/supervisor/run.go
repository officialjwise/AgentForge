package supervisor

import (
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
)

const (
	chunkSize  = 64 << 10
	flushAfter = 250 * time.Millisecond
	// lockWithin is how long a supervisor may take to leave after its last word.
	lockWithin = 5 * time.Second
)

// Executor runs every program under a supervisor of its own.
type Executor struct{}

var _ exec.Executor = Executor{}

// process is the worker's view of a supervisor.
type process struct {
	spec     exec.Spec
	observer exec.Observer
	link     *link
	exited   <-chan struct{} // Nil if another worker started the supervisor.
	child    domain.Child
	tails    [2]tail
	told     bool // Of the time limit.

	done chan struct{}
	exit domain.Exit
	err  error
}

// Start starts a supervisor and lets it start the program.
func (Executor) Start(spec exec.Spec, observer exec.Observer) (exec.Process, error) {
	l, exited, err := launch(spec.Folder, Order{
		Run: spec.Run, Attempt: spec.Attempt, Program: spec.Program, Argv: spec.Argv, Dir: spec.Dir, Env: spec.Env,
		Timeout: spec.Timeout, Grace: spec.Grace, OutputLimit: spec.OutputLimit, StreamLimit: spec.StreamLimit,
		Secrets: spec.Secrets, Input: spec.Input,
	})
	if err != nil {
		return nil, err
	}
	// Until the gate opens, the end of the connection is enough for the supervisor to give up.
	giveUp := func(why error) (exec.Process, error) {
		l.conn.Close()
		return nil, why
	}
	state, err := l.next(answerWithin)
	switch {
	case err != nil:
		return giveUp(fmt.Errorf("the supervisor gave no answer: %w", err))
	case state.Phase != Placed:
		return giveUp(errors.New(state.Reason))
	}
	if err := observer.Placed(state.Child); err != nil {
		return giveUp(err)
	}
	p := &process{spec: spec, observer: observer, link: l, exited: exited, child: state.Child, done: make(chan struct{})}
	for i, name := range Streams {
		f, err := OpenOutput(spec.Folder, name)
		if err != nil {
			p.closeTails()
			return giveUp(err)
		}
		p.tails[i] = tail{name: name, file: f}
	}
	// From here on the program may run. An error of the connection says nothing about it any more.
	err = l.send(request{Go: true})
	if err == nil {
		state, err = l.decided()
	}
	if err == nil && state.Phase == NotStarted {
		p.closeTails()
		return giveUp(errors.New(state.Reason))
	}
	if err != nil {
		l.conn.Close()
		found := p.lost()
		if found.Result != nil {
			// It ended so soon that nobody heard of its start. The observer hears of the rest after that.
			go func() {
				defer p.closeTails()
				p.finish(*found.Result)
			}()
			return p, nil
		}
		p.closeTails()
		if found.NotStarted {
			return nil, fmt.Errorf("the supervisor ended before the start: %w", err)
		}
		return nil, errors.Join(exec.ErrUnknown, err)
	}
	go p.follow(state)
	return p, nil
}

// Past is what an earlier life of the worker has passed on already.
type Past struct {
	Offset   [2]int64 // Of each output, in the order of Streams.
	Over     [2]bool  // A limit was reached, and that was said.
	Stopping bool     // It was said that the time is over.
}

// Attach takes up a program that an earlier life of the worker started. The errors mean the same as those of
// Start. If the program runs no more, living is false and what is left of its output is passed on at once.
func Attach(spec exec.Spec, child domain.Child, past Past, observer exec.Observer) (running exec.Process, living bool, err error) {
	p := &process{spec: spec, observer: observer, child: child, told: past.Stopping, done: make(chan struct{})}
	for i, name := range Streams {
		// If it is gone, the first look at it says that something is missing.
		f, _ := OpenOutput(spec.Folder, name)
		p.tails[i] = tail{name: name, file: f, offset: past.Offset[i], over: past.Over[i]}
	}
	state, err := p.connect()
	if err == nil && state.Phase != NotStarted && state.Result == nil {
		go p.follow(state)
		return p, true, nil
	}
	if p.link != nil {
		p.link.conn.Close()
	}
	result, notStarted := state.Result, err == nil && state.Phase == NotStarted
	if err != nil && !errors.Is(err, errOther) {
		found := p.lost()
		result, notStarted = found.Result, found.NotStarted
	}
	if result == nil {
		p.closeTails()
		if notStarted {
			return nil, false, errors.New("the program was never started")
		}
		return nil, false, errors.Join(exec.ErrUnknown, err)
	}
	go func() {
		defer p.closeTails()
		p.finish(*result)
	}()
	return p, false, nil
}

// errOther is a supervisor that lives and speaks of another program, or in a way that this worker does not
// know. Nothing is concluded from it, and it is left alone: it still keeps the time limit of its program.
var errOther = errors.New("the supervisor has another program or speaks another version")

// connect calls a supervisor and waits until the start of its program is decided.
func (p *process) connect() (state State, err error) {
	if p.link, err = dial(p.spec.Folder); err != nil {
		return state, err
	}
	if state, err = p.link.decided(); err != nil {
		return State{}, err
	}
	if state.Run != p.spec.Run || state.Attempt != p.spec.Attempt || !state.Child.Same(p.child) {
		return State{}, errOther
	}
	return state, nil
}

func (p *process) Child() domain.Child { return p.child }

func (p *process) Wait() (domain.Exit, error) {
	<-p.done
	return p.exit, p.err
}

func (p *process) Stop(mode domain.CancelMode) {
	// If the supervisor is gone, whoever follows it finds that out and ends the program.
	if p.link != nil {
		p.link.send(request{Stop: mode})
	}
}

// follow passes on what the supervisor says until its last word, or until it is gone.
func (p *process) follow(state State) {
	defer p.closeTails()
	defer p.link.conn.Close()
	states, failed := make(chan State), make(chan struct{})
	go func() {
		for last := state; !last.final(); {
			next, err := p.link.next(0)
			if err != nil {
				close(failed)
				return
			}
			states <- next
			last = next
		}
	}()
	flush := time.NewTicker(flushAfter)
	defer flush.Stop()
	for {
		p.show(state.Stdout, state.Stderr, false)
		p.tell(state.Cause)
		if state.Result != nil {
			p.finish(*state.Result)
			return
		}
		select {
		case state = <-states:
		case <-flush.C:
			p.show(state.Stdout, state.Stderr, true)
		case <-failed:
			if found := p.lost(); found.Result != nil {
				p.finish(*found.Result)
			} else {
				p.err = exec.ErrUnknown
				close(p.done)
			}
			return
		}
	}
}

// tell says once that the time is over.
func (p *process) tell(cause domain.StopCause) {
	if cause == domain.ByTimeout && !p.told {
		p.told = true
		p.observer.Stopping(cause)
	}
}

// finish passes the rest of the output on and says how the program ended.
func (p *process) finish(r Result) {
	r.Stdout, r.Stderr = p.bounded(r.Stdout), p.bounded(r.Stderr)
	p.tell(r.Cause)
	p.show(r.Stdout, r.Stderr, true)
	p.exit = domain.Exit{
		Code: r.Code, Signal: r.Signal, DurationMS: r.DurationMS, Cause: r.Cause,
		// Also if less was there than the record says.
		OutputTruncated: p.tails[0].over || p.tails[1].over,
	}
	if u := r.Usage; u != nil {
		totals := func(s Stream) domain.StreamTotals {
			return domain.StreamTotals{Produced: s.Produced, Kept: s.Kept, Redacted: s.Redacted}
		}
		p.exit.Details = &domain.ExitDetails{
			CoreDumped: u.CoreDumped, UserUS: u.User.Microseconds(), SystemUS: u.System.Microseconds(), MaxRSS: u.MaxRSS,
			EndedAt: r.EndedAt.UTC().Truncate(time.Millisecond), Stdout: totals(r.Stdout), Stderr: totals(r.Stderr),
			OutputHeld: r.OutputHeld, Unseen: r.Unseen,
		}
		if !p.exit.Details.Valid() {
			p.exit.Details = nil // The program can write into the record. Its end counts without what cannot be.
		}
	}
	if p.exited != nil {
		select {
		case <-p.exited: // Nobody writes into the folder any more.
		case <-time.After(lockWithin):
		}
	}
	close(p.done)
}

// lost is for a supervisor that is gone without a last word. Its program must not go on, since nobody
// keeps its limits any more.
func (p *process) lost() Found {
	found, err := Settle(p.spec.Folder, p.spec.Run, p.spec.Attempt, p.child)
	if err != nil {
		return Found{}
	}
	return found
}

// Settle finds out what became of a program whose supervisor is gone. It has a result only if the record
// speaks of exactly this child. Otherwise it ends the group of the child, if that can be recognized, and
// says that nobody knows more. While the supervisor lives it fails.
func Settle(folder, run, attempt string, child domain.Child) (Found, error) {
	var lock *os.File
	for deadline := time.Now().Add(lockWithin); ; time.Sleep(10 * time.Millisecond) {
		var err error
		if lock, err = takeLock(folder); err == nil {
			break
		}
		if !errors.Is(err, errHeld) || time.Now().After(deadline) {
			return Found{}, err
		}
	}
	defer lock.Close()
	found, err := ReadRecord(folder, run, attempt)
	ours := found.Child != nil && found.Child.Same(child)
	if err == nil && ours && found.NotStarted {
		return found, nil
	}
	if err == nil && ours && found.Result != nil && found.ResultOf.Same(child) {
		return found, nil
	}
	End(child, lockWithin)
	return Found{}, exec.ErrUnknown
}

// tail reads an output while the supervisor writes it.
type tail struct {
	name   string
	file   *os.File
	offset int64
	over   bool // A limit was reached, and the observer knows it.
}

func (p *process) closeTails() {
	for _, t := range p.tails {
		if t.file != nil {
			t.file.Close()
		}
	}
}

// show passes on what is there: whole parts, or everything.
func (p *process) show(stdout, stderr Stream, all bool) {
	for i, known := range []Stream{stdout, stderr} {
		p.tails[i].pass(p.observer, p.bounded(known), all)
	}
}

// bounded cuts what was said about an output. A supervisor never keeps more than the limit. What says so is
// not from it, or was changed.
func (p *process) bounded(s Stream) Stream {
	if s.Kept > p.spec.StreamLimit {
		s.Kept, s.Cut = p.spec.StreamLimit, CutByStream
	}
	return s
}

func (t *tail) pass(observer exec.Observer, known Stream, all bool) {
	for left := known.Kept - t.offset; !t.over && left > 0 && (all || left >= chunkSize); left = known.Kept - t.offset {
		part := make([]byte, min(left, chunkSize))
		if _, err := t.file.ReadAt(part, t.offset); err != nil {
			// Something has taken the output away again. What is missing is said to be missing.
			t.over = true
			observer.Output(t.name, uint64(t.offset), nil, true)
			return
		}
		t.over = known.Cut != "" && left == int64(len(part))
		observer.Output(t.name, uint64(t.offset), part, t.over)
		t.offset += int64(len(part))
	}
	if all && known.Cut != "" && !t.over {
		t.over = true
		observer.Output(t.name, uint64(t.offset), nil, true)
	}
}
