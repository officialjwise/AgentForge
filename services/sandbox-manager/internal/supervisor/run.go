package supervisor

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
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
		f, err := os.Open(filepath.Join(spec.Folder, name))
		if err != nil {
			p.closeTails()
			return giveUp(err)
		}
		p.tails[i] = tail{name: name, file: f}
	}
	// From here on the program may run. An error of the connection says nothing about it any more.
	err = l.send(request{Go: true})
	if err == nil {
		state, err = l.next(answerWithin)
		for err == nil && state.Phase == Placed {
			state, err = l.next(answerWithin)
		}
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

func (p *process) Child() domain.Child { return p.child }

func (p *process) Wait() (domain.Exit, error) {
	<-p.done
	return p.exit, p.err
}

func (p *process) Stop(mode domain.CancelMode) {
	// If the supervisor is gone, whoever follows it finds that out and ends the program.
	p.link.send(request{Stop: mode})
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
		if state.Cause == domain.ByTimeout && !p.told {
			p.told = true
			p.observer.Stopping(domain.ByTimeout)
		}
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

// finish passes the rest of the output on and says how the program ended.
func (p *process) finish(r Result) {
	p.show(r.Stdout, r.Stderr, true)
	p.exit = domain.Exit{
		Code: r.Code, Signal: r.Signal, DurationMS: r.DurationMS, Cause: r.Cause,
		OutputTruncated: r.Stdout.Cut != "" || r.Stderr.Cut != "",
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
		p.tails[i].pass(p.observer, known, all)
	}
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
