package supervisor

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/redact"
)

// OpenOutput opens what is kept of an output. The program runs as the same user and may have put something
// else there, so nothing but a plain file is opened, and nothing that would make the worker wait.
func OpenOutput(folder, stream string) (*os.File, error) {
	return openPlain(filepath.Join(folder, stream), os.O_RDONLY)
}

func openPlain(path string, flags int) (*os.File, error) {
	f, err := os.OpenFile(path, flags|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0o600)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err == nil && !info.Mode().IsRegular() {
		err = fmt.Errorf("%s is not a plain file", filepath.Base(path))
	}
	if err != nil {
		f.Close()
		return nil, err
	}
	return f, nil
}

// budget shares the limit of a run between its two outputs. A quarter is kept for each of them, so that a
// loud one does not push out the other just when that has the error message. The other half goes to
// whichever comes first.
type budget struct {
	stream int64 // The limit of each output.
	own    [2]int64
	shared int64
}

func newBudget(run, stream int64) *budget {
	quarter := run / 4
	return &budget{stream: stream, own: [2]int64{quarter, quarter}, shared: run - 2*quarter}
}

// take returns how much of n bytes output i may still keep after used bytes, and what cut it. Once
// something is cut there is nothing left for this output, so what is kept has no gap.
func (b *budget) take(i int, used, n int64) (int64, Cut) {
	byStream, byRun := b.stream-used, b.own[i]+b.shared
	allowed, cut := n, Cut("")
	if byStream < allowed {
		allowed, cut = byStream, CutByStream
	}
	if byRun < allowed {
		allowed, cut = byRun, CutByRun
	}
	fromOwn := min(allowed, b.own[i])
	b.own[i] -= fromOwn
	b.shared -= allowed - fromOwn
	return allowed, cut
}

// outputs reads both outputs of the program and keeps what the limits allow. It never waits for anybody
// who wants to see them, and goes on reading when the limits are reached. Secrets are taken out before
// anything is written. Nobody can ask it not to do that.
type outputs struct {
	mu      sync.Mutex
	budget  *budget
	clean   [2]*redact.Redactor // One for each, since a secret can be cut in two by the parts.
	streams [2]Stream
	files   [2]*os.File
	pipes   [2]*os.File
	reading sync.WaitGroup
	held    [2]bool
	changed func() // Called without the lock.
}

func (o *outputs) read(i int) {
	defer o.pipes[i].Close()
	buffer := make([]byte, 32<<10)
	for {
		n, err := o.pipes[i].Read(buffer)
		if n > 0 {
			o.keep(i, buffer[:n])
			o.changed()
		}
		if err != nil {
			if errors.Is(err, os.ErrDeadlineExceeded) {
				o.mu.Lock()
				o.held[i] = true
				o.mu.Unlock()
			}
			return
		}
	}
}

func (o *outputs) keep(i int, part []byte) {
	o.mu.Lock()
	defer o.mu.Unlock()
	s := &o.streams[i]
	s.Produced += int64(len(part))
	if s.Cut == "" { // What is thrown away needs no cleaning.
		o.store(i, o.clean[i].Write(part))
	}
}

// store writes what is left after the cleaning. The limits count this and not what the program wrote.
func (o *outputs) store(i int, part []byte) {
	s := &o.streams[i]
	s.Redacted = o.clean[i].Count()
	if len(part) == 0 {
		return
	}
	allowed, cut := o.budget.take(i, s.Kept, int64(len(part)))
	written, err := o.files[i].Write(part[:allowed])
	s.Kept += int64(written)
	s.Cut = cut
	if err != nil {
		s.Cut = CutByDisk
	}
}

func (o *outputs) state() (stdout, stderr Stream) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.streams[0], o.streams[1]
}

// finish reads what is left and puts it on disk. It says whether something still holds an output open.
func (o *outputs) finish() (held bool, err error) {
	deadline := time.Now().Add(drainFor)
	for _, p := range o.pipes {
		// An error means that this one is closed already.
		p.SetReadDeadline(deadline)
	}
	o.reading.Wait()
	o.mu.Lock()
	for i := range o.streams {
		if o.streams[i].Cut == "" {
			o.store(i, o.clean[i].End())
		}
	}
	o.mu.Unlock()
	for _, f := range o.files {
		err = errors.Join(err, f.Sync(), f.Close())
	}
	return o.held[0] || o.held[1], err
}
