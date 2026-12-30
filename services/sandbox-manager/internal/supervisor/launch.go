package supervisor

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	osexec "os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

// link is a worker's connection to a supervisor.
type link struct {
	conn interface {
		Read([]byte) (int, error)
		Write([]byte) (int, error)
		Close() error
		SetReadDeadline(time.Time) error
		SetWriteDeadline(time.Time) error
	}
	from *messages
	pid  int        // The supervisor, if this worker started it.
	mu   sync.Mutex // Held while something is sent.
}

func (l *link) send(r request) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.conn.SetWriteDeadline(time.Now().Add(answerWithin))
	return json.NewEncoder(l.conn).Encode(r)
}

// messages reads one message after the other, and none that is longer than allowed.
type messages struct {
	from    io.Reader
	left    int64
	decoder *json.Decoder
}

func reading(from io.Reader) *messages {
	m := &messages{from: from}
	m.decoder = json.NewDecoder(m)
	return m
}

var errTooLong = errors.New("the message is too long")

func (m *messages) Read(b []byte) (int, error) {
	if m.left <= 0 {
		return 0, errTooLong
	}
	n, err := m.from.Read(b[:min(int64(len(b)), m.left)])
	m.left -= int64(n)
	return n, err
}

func (m *messages) next(into any, most int64) error {
	m.left = most
	return m.decoder.Decode(into)
}

// next waits for a state. An error means that the supervisor is gone, or that it does not answer.
func (l *link) next(within time.Duration) (State, error) {
	var deadline time.Time
	if within > 0 {
		deadline = time.Now().Add(within)
	}
	l.conn.SetReadDeadline(deadline)
	var s State
	err := l.from.next(&s, maxMessage)
	if err == nil && s.Protocol == protocol && s.Result != nil && !s.Result.sound() {
		err = errors.New("the result cannot be")
	}
	return s, err
}

// decided waits until the start of the program is decided. However often it hears that this is not so yet,
// it does not wait longer than that takes.
func (l *link) decided() (s State, err error) {
	for deadline := time.Now().Add(2 * answerWithin); s.Phase == "" || s.Phase == Placed; {
		left := time.Until(deadline)
		if left <= 0 {
			return State{}, errors.New("the start is not decided in time")
		}
		if s, err = l.next(left); err != nil {
			return State{}, err
		}
		if s.Protocol != protocol {
			return State{}, errOther
		}
	}
	return s, nil
}

// launch starts a supervisor in the folder of an attempt and gives it its order. The supervisor does not
// open the gate before it hears so. exited closes when the supervisor is gone.
func launch(dir string, order Order) (l *link, exited <-chan struct{}, err error) {
	if !Able() {
		return nil, nil, errors.New("this program cannot be a supervisor: it does not call supervisor.Handle")
	}
	for _, text := range append(append([]string{order.Program, order.Dir}, order.Argv...), order.Env...) {
		if !utf8.ValidString(text) {
			return nil, nil, errors.New("a name in the order is not text")
		}
	}
	path, err := self()
	if err != nil {
		return nil, nil, err
	}
	mine, theirs, err := pair()
	if err != nil {
		return nil, nil, err
	}
	defer theirs.Close()
	problems, err := os.OpenFile(filepath.Join(dir, errorsFile), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		mine.Close()
		return nil, nil, err
	}
	defer problems.Close()
	command := &osexec.Cmd{
		Path: path, Args: []string{path, superviseArgument}, Dir: dir,
		Env:   []string{}, // Not nil, which would mean the worker's own.
		Stdin: theirs, Stderr: problems,
		// A session of its own: the end of the worker, or of its terminal, does not reach it.
		SysProcAttr: &syscall.SysProcAttr{Setsid: true},
	}
	if err := command.Start(); err != nil {
		mine.Close()
		return nil, nil, fmt.Errorf("the supervisor cannot be started: %w", err)
	}
	gone := make(chan struct{})
	go func() {
		// Nobody needs its exit code. If this worker dies first, the system reaps it.
		command.Wait()
		close(gone)
	}()
	l = &link{conn: mine, from: reading(mine), pid: command.Process.Pid}
	order.Protocol = protocol
	if err := l.send(request{Order: &order}); err != nil {
		mine.Close()
		return nil, nil, err
	}
	return l, gone, nil
}

// longest is how long the path of a socket may be on both systems, with some room.
const longest = 100

// dial calls the supervisor of an attempt. The path of its folder is often longer than an address may be,
// so then a short link leads there while the call is made.
func dial(folder string) (*link, error) {
	path := filepath.Join(folder, socketFile)
	if len(path) > longest {
		short, err := os.MkdirTemp("/tmp", "forge-")
		if err != nil {
			return nil, err
		}
		defer os.RemoveAll(short) // The link, and not what it leads to.
		way := filepath.Join(short, "d")
		if err := os.Symlink(folder, way); err != nil {
			return nil, err
		}
		path = filepath.Join(way, socketFile)
	}
	conn, err := net.DialTimeout("unix", path, answerWithin)
	if err != nil {
		return nil, err
	}
	return &link{conn: conn, from: reading(conn)}, nil
}

// pair makes two connected ends. Neither is handed on to a process unless it is named.
func pair() (mine, theirs *os.File, err error) {
	syscall.ForkLock.RLock()
	ends, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err == nil {
		unix.CloseOnExec(ends[0])
		unix.CloseOnExec(ends[1])
	}
	syscall.ForkLock.RUnlock()
	if err != nil {
		return nil, nil, err
	}
	// Ours has to know deadlines, so it must not block.
	if err := unix.SetNonblock(ends[0], true); err != nil {
		unix.Close(ends[0])
		unix.Close(ends[1])
		return nil, nil, err
	}
	return os.NewFile(uintptr(ends[0]), "supervisor"), os.NewFile(uintptr(ends[1]), "worker"), nil
}
