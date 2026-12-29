package supervisor

import (
	"errors"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// member is a process of a group.
type member struct {
	pid, session int
	start        string
}

// identify says how a process that lives now is recognized later.
func identify(pid int) (Child, error) {
	start, err := startOf(pid)
	if err != nil {
		return Child{}, err
	}
	session, err := unix.Getsid(pid)
	return Child{PID: pid, Start: start, Session: session, Boot: BootID()}, err
}

// Same says whether two descriptions mean the same process. What the system did not say is never equal.
func (c Child) Same(other Child) bool {
	return c.PID > 0 && c.Start != "" && c.Boot != "" && c.Session > 0 && c == other
}

// Presence is what can be seen of the group of a child.
type Presence int

const (
	// Gone means that no process of the group is left. One that made a session of its own is not seen.
	Gone Presence = iota
	// There means that the group has members, and all of them belong to this child.
	There
	// Unsure means that there are processes with this group number that may be somebody else's, or that
	// the system did not say.
	Unsure
)

// Look says whether anything of the group of a child is left. A number alone proves nothing, since the
// system gives it out again. So the session of every member is compared, and the start of the child itself.
func (c Child) Look() Presence {
	if boot := BootID(); boot != "" && c.Boot != "" && boot != c.Boot {
		return Gone // The machine was started again since.
	}
	members, err := group(c.PID)
	switch {
	case err != nil || c.PID <= 0:
		return Unsure
	case len(members) == 0:
		return Gone
	}
	for _, m := range members {
		if m.session != c.Session || m.pid == c.PID && m.start != c.Start {
			return Unsure
		}
	}
	return There
}

// End kills the group of a child whose supervisor is gone, if it is certainly the right one, and waits
// until nothing of it is left. It returns false if that cannot be said.
func (c Child) End(within time.Duration) bool {
	for deadline := time.Now().Add(within); ; time.Sleep(10 * time.Millisecond) {
		switch c.Look() {
		case Gone:
			return true
		case Unsure:
			return false
		}
		if time.Now().After(deadline) {
			return false
		}
		// Between the look and the signal lies a moment in which the group could end and its number be
		// given out again. Nothing can close it from outside of the parent.
		syscall.Kill(-c.PID, syscall.SIGKILL)
	}
}

// reap takes the result of a child that has ended. Only then does the system give its number out again.
func reap(pid int) (syscall.WaitStatus, error) {
	var status syscall.WaitStatus
	for {
		_, err := syscall.Wait4(pid, &status, 0, nil)
		if !errors.Is(err, syscall.EINTR) {
			return status, err
		}
	}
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
