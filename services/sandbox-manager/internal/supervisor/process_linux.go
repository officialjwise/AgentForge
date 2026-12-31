package supervisor

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// BootID identifies the present start of the machine. It is empty if the system does not say.
func BootID() string {
	content, _ := os.ReadFile("/proc/sys/kernel/random/boot_id")
	return strings.TrimSpace(string(content))
}

// rssUnit is what the system counts the largest memory of a process in.
const rssUnit = 1 << 10

// stat is what /proc says about a process.
type stat struct {
	state                       string
	pid, parent, group, session int
	start                       string // In ticks since the start of the machine.
}

func readStat(pid int) (stat, error) {
	content, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return stat{}, err
	}
	// The name of the program stands in brackets and may hold brackets and spaces itself.
	_, rest, found := strings.Cut(string(content[max(0, strings.LastIndexByte(string(content), ')')):]), ")")
	fields := strings.Fields(rest)
	if !found || len(fields) < 20 {
		return stat{}, fmt.Errorf("the system describes process %d in an unknown way", pid)
	}
	s := stat{state: fields[0], pid: pid, start: fields[19]}
	for i, to := range []*int{&s.parent, &s.group, &s.session} {
		if *to, err = strconv.Atoi(fields[i+1]); err != nil {
			return stat{}, err
		}
	}
	return s, nil
}

func startOf(pid int) (string, error) {
	s, err := readStat(pid)
	return s.start, err
}

// processes returns those that match and have not ended.
func processes(match func(stat) bool) ([]stat, error) {
	return all(func(s stat) bool { return s.state != "Z" && s.state != "X" && match(s) })
}

// all returns every process that matches, also one that has ended and was not reaped.
func all(match func(stat) bool) ([]stat, error) {
	proc, err := os.Open("/proc")
	if err != nil {
		return nil, err
	}
	defer proc.Close()
	names, err := proc.Readdirnames(-1)
	if err != nil {
		return nil, err
	}
	var out []stat
	for _, name := range names {
		pid, err := strconv.Atoi(name)
		if err != nil {
			continue
		}
		s, err := readStat(pid)
		if errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ESRCH) {
			continue // It has ended since.
		}
		if err != nil {
			return nil, err
		}
		if match(s) {
			out = append(out, s)
		}
	}
	return out, nil
}

// ended says whether a process only waits to be reaped, or is gone.
func ended(pid int) bool {
	s, err := readStat(pid)
	return err != nil || s.state == "Z" || s.state == "X"
}

// group returns the members of a process group that have not ended.
func group(number int) ([]member, error) {
	found, err := processes(func(s stat) bool { return s.group == number })
	var out []member
	for _, s := range found {
		out = append(out, member{pid: s.pid, session: s.session, start: s.start})
	}
	return out, err
}

// SeesAll says whether the supervisor finds every descendant of its program, also one that left the group.
const SeesAll = true

// adopt makes this process the parent of every descendant whose own parent ends. Without it those that
// left the group would go to the first process of the system, and nobody would find them again.
func adopt() error { return unix.Prctl(unix.PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) }

// adopted returns the children of this process except the program, also those that have ended.
func adopted(program int) (living, ended []int, err error) {
	self := os.Getpid()
	proc, err := all(func(s stat) bool { return s.parent == self && s.pid != program })
	for _, s := range proc {
		if s.state == "Z" || s.state == "X" {
			ended = append(ended, s.pid)
		} else {
			living = append(living, s.pid)
		}
	}
	return living, ended, err
}

// watchEnd returns a function that waits until a child has ended, and leaves it unreaped: its number
// stays taken until reap is called.
func watchEnd(pid int) (wait func() error, err error) {
	return func() error {
		for {
			var info unix.Siginfo
			err := unix.Waitid(unix.P_PID, pid, &info, unix.WEXITED|unix.WNOWAIT, nil)
			if !errors.Is(err, unix.EINTR) {
				return err
			}
		}
	}, nil
}

// forbidNewRights keeps the program that this thread becomes, and everything that it starts, from
// gaining rights through setuid programs such as sudo. It holds for one thread only.
func forbidNewRights() error { return unix.Prctl(unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) }

// self is the file of this program, also if another one has taken its place since.
func self() (string, error) { return "/proc/self/exe", nil }
