package supervisor

import (
	"errors"
	"fmt"
	"os"
	"syscall"

	"golang.org/x/sys/unix"
)

// BootID identifies the present start of the machine. It is empty if the system does not say.
// kern.boottime does not take its place: it is a time of day, and moves when the clock is set.
func BootID() string {
	id, _ := syscall.Sysctl("kern.bootsessionuuid")
	return id
}

// rssUnit is what the system counts the largest memory of a process in.
const rssUnit = 1

const zombie = 5 // SZOMB in <sys/proc.h>

func began(p unix.KinfoProc) string {
	return fmt.Sprintf("%d.%06d", p.Proc.P_starttime.Sec, p.Proc.P_starttime.Usec)
}

func startOf(pid int) (string, error) {
	p, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	if err != nil {
		return "", err
	}
	return began(*p), nil
}

// ended says whether a process only waits to be reaped, or is gone.
func ended(pid int) bool {
	p, err := unix.SysctlKinfoProc("kern.proc.pid", pid)
	return err != nil || p.Proc.P_stat == zombie
}

// group returns the members of a process group that have not ended.
func group(number int) ([]member, error) {
	found, err := unix.SysctlKinfoProcSlice("kern.proc.pgrp", number)
	if err != nil {
		return nil, err
	}
	var out []member
	for _, p := range found {
		if p.Proc.P_stat == zombie {
			continue
		}
		pid := int(p.Proc.P_pid)
		session, err := unix.Getsid(pid)
		if errors.Is(err, unix.ESRCH) {
			continue // It has ended since.
		}
		if err != nil {
			return nil, err
		}
		out = append(out, member{pid: pid, session: session, start: began(p)})
	}
	return out, nil
}

// SeesAll says whether the supervisor finds every descendant of its program, also one that left the group.
// macOS has nothing by which orphans could be adopted, so here it finds the group only.
const SeesAll = false

func adopt() error { return nil }

func adopted(int) (living, ended []int, err error) { return nil, nil, nil }

// watchEnd returns a function that waits until a child has ended, and leaves it unreaped: its number
// stays taken until reap is called. Go has no waitid on macOS.
func watchEnd(pid int) (wait func() error, err error) {
	queue, err := unix.Kqueue()
	if err != nil {
		return nil, err
	}
	unix.CloseOnExec(queue)
	var end unix.Kevent_t
	unix.SetKevent(&end, pid, unix.EVFILT_PROC, unix.EV_ADD|unix.EV_ONESHOT)
	end.Fflags = unix.NOTE_EXIT
	_, err = unix.Kevent(queue, []unix.Kevent_t{end}, nil, nil)
	if errors.Is(err, unix.ESRCH) {
		// Nobody but us can reap it, so it has ended and waits for that.
		unix.Close(queue)
		return func() error { return nil }, nil
	}
	if err != nil {
		unix.Close(queue)
		return nil, err
	}
	return func() error {
		defer unix.Close(queue)
		for {
			events := make([]unix.Kevent_t, 1)
			n, err := unix.Kevent(queue, nil, events, nil)
			if errors.Is(err, unix.EINTR) || err == nil && n == 0 {
				continue
			}
			return err
		}
	}, nil
}

// forbidNewRights does nothing: macOS has no such switch. A program can call sudo itself and gets as far
// as its user does without a password.
func forbidNewRights() error { return nil }

// self is the file of this program.
func self() (string, error) { return os.Executable() }
