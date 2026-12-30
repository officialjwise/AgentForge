package supervisor

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// record is one line of the record file. Each of them names the run and the attempt, so that a file in
// the wrong folder is not taken for an answer.
type record struct {
	Protocol int    `json:"protocol"`
	Type     string `json:"type"`
	Run      string `json:"run"`
	Attempt  string `json:"attempt"`

	Child  *Child           `json:"child,omitempty"`  // child and result
	Cause  domain.StopCause `json:"cause,omitempty"`  // stopping
	Reason string           `json:"reason,omitempty"` // not_started
	Result *Result          `json:"result,omitempty"` // result
}

const (
	recordChild      = "child"       // A child waits at the gate.
	recordOpen       = "open"        // The gate opens now. From here on the program may have run.
	recordStopping   = "stopping"    // Written before the first signal.
	recordNotStarted = "not_started" // Nothing has run and nothing will.
	recordResult     = "result"      // The program has ended.
	recordAbandoned  = "abandoned"   // By a worker: nobody took the attempt up, and nobody may any more.
)

// maxRecord is more than the few lines of a record can need.
const maxRecord = 1 << 20

// journal is the open record file.
type journal struct {
	file         *os.File
	run, attempt string
}

// write adds a line. It survives the death of any process at once, since the system has it then. Only
// lasting makes sure that it also survives the machine.
func (j *journal) write(r record, lasting bool) error {
	r.Protocol, r.Run, r.Attempt = protocol, j.run, j.attempt
	line, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if _, err := j.file.Write(append(line, '\n')); err != nil || !lasting {
		return err
	}
	return j.file.Sync()
}

// Found is what the record file of an attempt says.
type Found struct {
	Child      *Child
	Opened     bool
	Stopping   domain.StopCause
	NotStarted bool
	Reason     string
	Abandoned  bool
	Result     *Result
	// ResultOf is the child that the result speaks of.
	ResultOf Child
}

// errForeign is a record that belongs to another run or attempt.
var errForeign = errors.New("the record belongs to another attempt")

// ReadRecord reads the record file in the folder of an attempt. A last line that a crash cut off is left
// out. Every other damage is an error, since a record with a hole must not answer.
func ReadRecord(dir, run, attempt string) (Found, error) {
	var f Found
	file, err := openPlain(filepath.Join(dir, recordFile), os.O_RDONLY)
	if errors.Is(err, os.ErrNotExist) {
		return f, nil
	}
	if err != nil {
		return f, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, maxRecord+1))
	if err != nil {
		return f, err
	}
	if len(content) > maxRecord {
		return f, errors.New("the record is longer than any that a supervisor writes")
	}
	content = content[:bytes.LastIndexByte(content, '\n')+1]
	number := 0
	for line := range bytes.Lines(content) {
		number++
		var r record
		if err := json.Unmarshal(line, &r); err != nil {
			return Found{}, fmt.Errorf("line %d of the record is damaged: %w", number, err)
		}
		if r.Protocol != protocol {
			return Found{}, fmt.Errorf("line %d of the record is of another version", number)
		}
		if r.Run != run || r.Attempt != attempt {
			return Found{}, errForeign
		}
		switch r.Type {
		case recordChild:
			f.Child = r.Child
		case recordOpen:
			f.Opened = true
		case recordStopping:
			f.Stopping = r.Cause
		case recordNotStarted:
			f.NotStarted, f.Reason = true, r.Reason
		case recordAbandoned:
			f.NotStarted, f.Abandoned = true, true
		case recordResult:
			if r.Result == nil || r.Child == nil {
				return Found{}, fmt.Errorf("line %d of the record has no result", number)
			}
			if !r.Result.sound() {
				return Found{}, fmt.Errorf("line %d of the record has a result that cannot be", number)
			}
			f.Result, f.ResultOf = r.Result, *r.Child
		default:
			return Found{}, fmt.Errorf("line %d of the record is of an unknown kind", number)
		}
	}
	return f, nil
}

// errHeld says that a supervisor lives.
var errHeld = errors.New("a supervisor holds the lock of this attempt")

// takeLock takes the lock of an attempt, or fails at once with errHeld. Closing the file releases it, and
// so does the end of the process. It is never handed on to the program.
func takeLock(dir string) (*os.File, error) {
	f, err := openPlain(filepath.Join(dir, lockFile), os.O_CREATE|os.O_RDWR)
	if err != nil {
		return nil, err
	}
	for {
		err = unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if !errors.Is(err, syscall.EINTR) {
			break
		}
	}
	if err != nil {
		f.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errHeld
		}
		return nil, err
	}
	return f, nil
}

// openJournal opens the record file for writing. The caller holds the lock.
func openJournal(dir, run, attempt string) (j *journal, empty bool, err error) {
	f, err := openPlain(filepath.Join(dir, recordFile), os.O_CREATE|os.O_RDWR|os.O_APPEND)
	if err != nil {
		return nil, false, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, false, err
	}
	return &journal{file: f, run: run, attempt: attempt}, info.Size() == 0, nil
}

// Abandon gives an attempt up that no supervisor has taken. A supervisor that comes later finds the mark
// and starts nothing. While one lives it fails with an error, and if one was there it returns false.
func Abandon(dir, run, attempt string) (bool, error) {
	lock, err := takeLock(dir)
	if err != nil {
		return false, err
	}
	defer lock.Close()
	j, empty, err := openJournal(dir, run, attempt)
	if err != nil {
		return false, err
	}
	defer j.file.Close()
	if !empty {
		return false, nil
	}
	return true, j.write(record{Type: recordAbandoned}, true)
}
