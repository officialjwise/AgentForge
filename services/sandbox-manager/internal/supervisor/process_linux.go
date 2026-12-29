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
		if s.state != "Z" && s.state != "X" && match(s) {
			out = append(out, s)
		}
	}
	return out, nil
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
