package supervisor

import (
	"os"
	osexec "os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// resident asks the system how much memory a process has, in bytes. It is 0 if the process is gone.
func resident(pid int) int64 {
	out, err := osexec.Command("/bin/ps", "-o", "rss=", "-p", strconv.Itoa(pid)).Output()
	if err != nil {
		return 0
	}
	n, _ := strconv.ParseInt(strings.TrimSpace(string(out)), 10, 64)
	return n << 10
}

// openFiles counts what this process has open.
func openFiles() (n int) {
	for i := range 1024 {
		if _, err := unix.FcntlInt(uintptr(i), unix.F_GETFD, 0); err == nil {
			n++
		}
	}
	return n
}

// counting keeps only the first output, as a worker keeps none.
type counting struct {
	*seen
	other atomic.Int64
}

func (c *counting) Output(stream string, offset uint64, content []byte, truncated bool) {
	if stream == stdoutFile {
		c.seen.Output(stream, offset, content, truncated)
		return
	}
	c.other.Add(int64(len(content)))
}

// 4B-N02: the output is read to its end and thrown away above the limit, and neither the worker nor the
// supervisor holds it in memory. With the race detector the memory is logged only: it measures the detector.
func TestFlood(t *testing.T) {
	if testing.Short() {
		t.Skip("writes 1 GiB")
	}
	const written, most = 1 << 30, 32 << 20
	spec, s := script(t, "echo ready; while [ ! -e go ]; do sleep 0.02; done; head -c 1073741824 /dev/zero >&2"), &counting{seen: observer()}
	spec.Dir = t.TempDir()
	p := execute(t, spec, s)
	until(t, "ready", func() bool { return s.get(stdoutFile) != "" })
	ours := []int{os.Getpid(), p.(*process).link.pid}
	var before, peak [2]int64
	for i, pid := range ours {
		if before[i] = resident(pid); before[i] == 0 {
			t.Fatal("the system does not say how much memory is used")
		}
	}
	must(t, os.WriteFile(filepath.Join(spec.Dir, "go"), nil, 0o600))
	ended := make(chan struct{})
	go func() { p.Wait(); close(ended) }()
	for running := true; running; {
		for i, pid := range ours {
			peak[i] = max(peak[i], resident(pid))
		}
		select {
		case <-ended:
			running = false
		case <-time.After(20 * time.Millisecond):
		}
	}
	e, err := p.Wait()
	must(t, err)
	f, err := ReadRecord(spec.Folder, spec.Run, spec.Attempt)
	must(t, err)
	want := Stream{Produced: written, Kept: spec.StreamLimit, Cut: CutByStream}
	if e.Code != 0 || !e.OutputTruncated || f.Result == nil || f.Result.Stderr != want || s.other.Load() != want.Kept {
		t.Errorf("%+v, %+v, %d bytes passed on", e, f.Result, s.other.Load())
	}
	for i, who := range []string{"worker", "supervisor"} {
		t.Logf("%s: %d MiB, then at most %d", who, before[i]>>20, peak[i]>>20)
		if peak[i]-before[i] > most && !raceDetector {
			t.Errorf("the %s grew by %d bytes", who, peak[i]-before[i])
		}
	}
}

// 4B-N05: nothing piles up over many programs. The times are logged for 4B-N01 and judged by nobody here,
// since they say more about the machine than about the code. "make limits" runs all of them: with the race
// detector each one takes a second longer.
func TestManyPrograms(t *testing.T) {
	count := 1000
	if testing.Short() || raceDetector {
		count = 30
	}
	spec := script(t, "")
	spec.Program, spec.Argv = "/usr/bin/true", []string{"true"}
	var took []time.Duration
	var before int
	for i := range count {
		spec.Folder = t.TempDir()
		began := time.Now()
		p, err := Executor{}.Start(spec, observer())
		must(t, err)
		took = append(took, time.Since(began))
		if e, err := p.Wait(); err != nil || e.Code != 0 {
			t.Fatalf("program %d: %+v %v", i, e, err)
		}
		if i == 9 {
			before = openFiles()
		}
	}
	if now := openFiles(); now > before+5 || now < before-5 {
		t.Errorf("%d open files after 10 programs, %d after %d", before, now, count)
	}
	until(t, "no child is left, also none that waits to be reaped", func() bool {
		// The program that asks is a child itself while it runs.
		return len(childrenOf(t, os.Getpid())) <= 1
	})
	slices.Sort(took)
	t.Logf("start of a program, %d times: median %s, p95 %s, longest %s", count, took[count/2], took[count*95/100], took[count-1])
}

// 4B-N04: a program that ignores the word is gone at the latest half a second after limit and grace.
func TestPrecisionOfTheLimit(t *testing.T) {
	spec, s := script(t, "trap '' TERM; while :; do sleep 0.02; done"), observer()
	spec.Timeout, spec.Grace = 600*time.Millisecond, 400*time.Millisecond
	e, err := execute(t, spec, s).Wait()
	must(t, err)
	least := (spec.Timeout + spec.Grace).Milliseconds()
	if e.Cause != domain.ByTimeout || e.Signal != "SIGKILL" || e.DurationMS < least || e.DurationMS > least+500 {
		t.Errorf("%+v", e)
	}
	t.Logf("limit and grace %d ms, ended after %d ms", least, e.DurationMS)
}
