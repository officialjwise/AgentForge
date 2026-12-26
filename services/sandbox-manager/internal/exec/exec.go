// Package exec runs the process of an attempt. This basic executor takes argv only: no shell and no
// terminal. ForgeTerminal (4B) replaces it behind the same interface.
//
// It gives no isolation. The process has every right of the user that the worker runs as. Descendants
// that stay in its process group end with it; one that leaves the group does not.
package exec

import (
	"errors"
	"os"
	osexec "os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

const (
	// DefaultGrace is how long a process has to end after a graceful cancel (4A-F10).
	DefaultGrace = 10 * time.Second
	chunkSize    = 64 << 10
	flushAfter   = 250 * time.Millisecond
	drainFor     = 2 * time.Second
)

// Spec is one process. Every field is needed.
type Spec struct {
	Program     string   // An absolute path.
	Argv        []string // Including the name of the program.
	Dir         string
	Env         []string // All of it. Nothing is inherited.
	Timeout     time.Duration
	Grace       time.Duration
	OutputLimit int64 // Of both streams together. What exceeds it is dropped, not the process.
}

// Observer is told what happens. Calls come one at a time and before Wait returns.
type Observer interface {
	// Output gets a part of a stream. Truncated marks the last part before the limit.
	Output(stream string, offset uint64, content []byte, truncated bool)
	// Stopping is called when the time is over, before the first signal.
	Stopping(cause domain.StopCause)
}

// Executor starts processes.
type Executor interface {
	Start(Spec, Observer) (Process, error)
}

// Process is a running process.
type Process interface {
	PID() int
	// Stop returns at once. Repeating it changes nothing, except that Terminate ends a grace period.
	Stop(domain.CancelMode)
	// Wait blocks until the process has ended and its output has been read.
	Wait() domain.Exit
}

// Basic is the executor of 4A.
type Basic struct{}

type process struct {
	spec     Spec
	command  *osexec.Cmd
	observer Observer
	began    time.Time
	done     chan struct{}
	exit     domain.Exit

	mu    sync.Mutex
	ended bool
	cause domain.StopCause
	kill  *time.Timer

	output  sync.Mutex // Held during every call to the observer.
	left    int64
	dropped bool
}

// Start runs a process in a process group of its own.
func (Basic) Start(spec Spec, observer Observer) (Process, error) {
	p := &process{spec: spec, observer: observer, done: make(chan struct{}), cause: domain.BySelf, left: spec.OutputLimit}
	p.command = &osexec.Cmd{
		Path: spec.Program, Args: spec.Argv, Dir: spec.Dir, Env: append([]string{}, spec.Env...),
		SysProcAttr: &syscall.SysProcAttr{Setpgid: true},
	}
	var ends []*os.File
	closeAll := func() {
		for _, f := range ends {
			f.Close()
		}
	}
	pipe := func() (*os.File, *os.File, error) {
		r, w, err := os.Pipe()
		if err == nil {
			ends = append(ends, r, w)
		}
		return r, w, err
	}
	stdout, stdoutEnd, err1 := pipe()
	stderr, stderrEnd, err2 := pipe()
	if err := errors.Join(err1, err2); err != nil {
		closeAll()
		return nil, err
	}
	p.command.Stdout, p.command.Stderr = stdoutEnd, stderrEnd
	p.began = time.Now()
	if err := p.command.Start(); err != nil {
		closeAll()
		return nil, err
	}
	stdoutEnd.Close()
	stderrEnd.Close()

	var reading sync.WaitGroup
	reading.Go(func() { p.read("stdout", stdout) })
	reading.Go(func() { p.read("stderr", stderr) })
	timeout := time.AfterFunc(spec.Timeout, p.timeout)
	go func() {
		err := p.command.Wait()
		p.finish(err)
		timeout.Stop()
		// Something that the process started may still hold the pipes open.
		deadline := time.Now().Add(drainFor)
		stdout.SetReadDeadline(deadline)
		stderr.SetReadDeadline(deadline)
		reading.Wait()
		p.exit.OutputTruncated = p.dropped
		close(p.done)
	}()
	return p, nil
}

func (p *process) PID() int { return p.command.Process.Pid }

func (p *process) Wait() domain.Exit {
	<-p.done
	return p.exit
}

// signal reaches the whole process group. The caller holds mu. Until the process has been waited for,
// its number belongs to it. Finish signals after that: if nothing is left of the group, its number is
// free, and in theory somebody else may have it by then (4B).
func (p *process) signal(s syscall.Signal) { syscall.Kill(-p.command.Process.Pid, s) }

func (p *process) Stop(mode domain.CancelMode) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ended {
		return
	}
	if mode == domain.Terminate {
		if p.cause != domain.ByTimeout {
			p.cause = domain.ByKill
		}
		p.signal(syscall.SIGKILL)
		return
	}
	if p.cause == domain.BySelf {
		p.gently(domain.ByCancel)
	}
}

func (p *process) timeout() {
	p.mu.Lock()
	stop := !p.ended && p.cause == domain.BySelf
	p.mu.Unlock()
	if !stop {
		return
	}
	p.output.Lock()
	p.observer.Stopping(domain.ByTimeout)
	p.output.Unlock()
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.ended && p.cause == domain.BySelf {
		p.gently(domain.ByTimeout)
	}
}

// gently asks the process to end and kills it when the grace period is over.
func (p *process) gently(cause domain.StopCause) {
	p.cause = cause
	p.signal(syscall.SIGTERM)
	p.kill = time.AfterFunc(p.spec.Grace, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.ended {
			return
		}
		if p.cause == domain.ByCancel {
			p.cause = domain.ByKill
		}
		p.signal(syscall.SIGKILL)
	})
}

// finish records how the process ended and ends what is left of its group.
func (p *process) finish(err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.ended = true
	if p.kill != nil {
		p.kill.Stop()
	}
	p.exit = domain.Exit{DurationMS: time.Since(p.began).Milliseconds(), Cause: p.cause, Code: -1}
	if state := p.command.ProcessState; state != nil {
		status, _ := state.Sys().(syscall.WaitStatus)
		if status.Signaled() {
			p.exit.Signal = signalName(status.Signal())
		} else {
			p.exit.Code = state.ExitCode()
		}
	}
	p.signal(syscall.SIGKILL)
}

func signalName(s syscall.Signal) string {
	names := map[syscall.Signal]string{
		syscall.SIGHUP: "SIGHUP", syscall.SIGINT: "SIGINT", syscall.SIGQUIT: "SIGQUIT", syscall.SIGILL: "SIGILL",
		syscall.SIGTRAP: "SIGTRAP", syscall.SIGABRT: "SIGABRT", syscall.SIGBUS: "SIGBUS", syscall.SIGFPE: "SIGFPE",
		syscall.SIGKILL: "SIGKILL", syscall.SIGSEGV: "SIGSEGV", syscall.SIGPIPE: "SIGPIPE", syscall.SIGALRM: "SIGALRM",
		syscall.SIGTERM: "SIGTERM", syscall.SIGUSR1: "SIGUSR1", syscall.SIGUSR2: "SIGUSR2",
		syscall.SIGXCPU: "SIGXCPU", syscall.SIGXFSZ: "SIGXFSZ", syscall.SIGSYS: "SIGSYS",
	}
	if name, ok := names[s]; ok {
		return name
	}
	return "SIG" + s.String()
}

// read passes a stream on in parts of at most 64 KiB, and what there is after a quarter of a second.
func (p *process) read(stream string, from *os.File) {
	defer from.Close()
	parts := make(chan []byte)
	go func() {
		defer close(parts)
		buffer := make([]byte, 32<<10)
		for {
			n, err := from.Read(buffer)
			if n > 0 {
				parts <- append([]byte(nil), buffer[:n]...)
			}
			if err != nil {
				return // The end of the stream or the deadline after the end of the process.
			}
		}
	}()
	var held []byte
	var offset uint64
	send := func(n int) {
		if n > 0 {
			offset += uint64(p.pass(stream, offset, held[:n]))
			held = held[n:]
		}
	}
	tick := time.NewTicker(flushAfter)
	defer tick.Stop()
	for {
		select {
		case part, more := <-parts:
			held = append(held, part...)
			for len(held) >= chunkSize {
				send(chunkSize)
			}
			if !more {
				send(len(held))
				return
			}
		case <-tick.C:
			send(len(held))
		}
	}
}

// pass gives output to the observer up to the limit, and returns how much of it was passed on.
func (p *process) pass(stream string, offset uint64, content []byte) int {
	p.output.Lock()
	defer p.output.Unlock()
	if p.dropped {
		return 0
	}
	if int64(len(content)) > p.left {
		content, p.dropped = content[:p.left], true
	}
	p.left -= int64(len(content))
	p.observer.Output(stream, offset, content, p.dropped)
	return len(content)
}
