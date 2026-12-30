package broker

import (
	"context"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// read collects an output and checks that each piece begins where the one before it ended.
func (b *bench) read(q OutputRequest) (text string, missing uint64, cut bool, err error) {
	b.Helper()
	position := q.From
	err = b.b.Output(b.Context(), b.tenant, q, func(p Piece) error {
		if p.Offset != position || len(p.Content) > backend.MaxPart || len(p.Content) > 0 && p.Missing > 0 {
			b.Errorf("a piece at %d with %d bytes and %d missing, after position %d", p.Offset, len(p.Content), p.Missing, position)
		}
		position += uint64(len(p.Content)) + p.Missing
		text, missing, cut = text+string(p.Content), missing+p.Missing, cut || p.Cut
		return nil
	})
	return text, missing, cut, err
}

// Whoever comes back goes on exactly where it was.
func TestOutputFromAnywhere(t *testing.T) {
	const lines = 200
	b, _, _, w := simple(t, nil)
	run := b.run(w, fake.Chatty, strconv.Itoa(lines))
	r := b.closes(run, domain.Succeeded)
	whole := strings.Repeat("line\n", lines)
	random := rand.New(rand.NewPCG(1, 2))
	positions := []int{0, 1, 5, len(whole) - 1, len(whole)}
	for range 100 {
		positions = append(positions, random.IntN(len(whole)+1))
	}
	for i, from := range positions {
		q := OutputRequest{Run: run, Stream: "stdout", From: uint64(from), Follow: i%2 == 0}
		if i%3 == 0 {
			q.Attempt = r.Last.ID
		}
		if text, missing, cut, err := b.read(q); err != nil || text != whole[from:] || missing != 0 || cut {
			t.Fatalf("from %d: %d bytes, %d missing, cut %v, %v", from, len(text), missing, cut, err)
		}
	}
	for name, q := range map[string]OutputRequest{
		"beyond the end":   {Run: run, Stream: "stdout", From: uint64(len(whole)) + 1000, Follow: true},
		"the other output": {Run: run, Stream: "stderr", Follow: true},
	} {
		if text, _, _, err := b.read(q); err != nil || text != "" {
			t.Errorf("%s: %q, %v", name, text, err)
		}
	}
	for name, c := range map[string]struct {
		q    OutputRequest
		want domain.Code
	}{
		"no output named":             {OutputRequest{Run: run}, domain.Invalid},
		"an output that is not there": {OutputRequest{Run: run, Stream: "stdin"}, domain.Invalid},
		"an impossible position":      {OutputRequest{Run: run, Stream: "stdout", From: math.MaxUint64}, domain.Invalid},
		"no attempt of this run":      {OutputRequest{Run: run, Stream: "stdout", Attempt: domain.NewID(domain.Attempt)}, domain.NotFound},
		"no ID of an attempt":         {OutputRequest{Run: run, Stream: "stdout", Attempt: "x"}, domain.Invalid},
		"no run":                      {OutputRequest{Run: domain.NewID(domain.Run), Stream: "stdout"}, domain.NotFound},
	} {
		_, _, _, err := b.read(c.q)
		refuses(t, name, err, c.want)
	}
}

// Each attempt has its own output, and a reader stays with the one it began with.
func TestOutputOfEachAttempt(t *testing.T) {
	b, _, _, w := simple(t, nil)
	run := b.run(w, fake.Fails)
	first := b.closes(run, domain.Failed).Last
	if _, err := b.resume(run, first.ID); err != nil {
		t.Fatal(err)
	}
	b.until("the second attempt has ended", func() bool {
		r := b.look(run)
		return r.Last.ID != first.ID && r.State == statemachine.RunClosed
	})
	second := b.look(run).Last.ID
	for attempt, want := range map[string]string{"": second, first.ID: first.ID, second: second} {
		if text, _, _, err := b.read(OutputRequest{Run: run, Attempt: attempt, Stream: "stdout", Follow: true}); err != nil || text != want+"\n" {
			t.Errorf("attempt %q: %q, %v", attempt, text, err)
		}
	}
}

// script waits for a file between two outputs, so that the test decides when the program goes on.
const script = `echo one; echo wrong >&2; while [ ! -e go ]; do sleep 0.02; done; echo two; echo three`

func (b *bench) letGo(config local.Config, workspace string) {
	b.Helper()
	if err := os.WriteFile(filepath.Join(config.Roots[0], workspace, "go"), nil, 0o600); err != nil {
		b.Fatal(err)
	}
}

// What a program writes can be read while it still runs.
func TestLiveOutput(t *testing.T) {
	b, a, config, connect, w := realBackend(t, nil)
	connect(a)
	run := b.run(w, "/bin/sh", "-c", script)
	var text string
	err := b.b.Output(t.Context(), b.tenant, OutputRequest{Run: run, Stream: "stdout", Follow: true}, func(p Piece) error {
		if text == "" {
			if state := b.look(run).State; state != statemachine.RunRunning {
				t.Errorf("the first output came when the run was %s", state)
			}
			b.letGo(config, w)
		}
		text += string(p.Content)
		return nil
	})
	if err != nil || text != "one\ntwo\nthree\n" {
		t.Errorf("%q, %v", text, err)
	}
	b.closes(run, domain.Succeeded)
	if text, _, _, err := b.read(OutputRequest{Run: run, Stream: "stderr", Follow: true}); err != nil || text != "wrong\n" {
		t.Errorf("the other output: %q, %v", text, err)
	}
}

// While the worker is away nothing can be read. Afterwards a reader goes on from its position.
func TestOutputAcrossLostConnection(t *testing.T) {
	b, a, config, connect, w := realBackend(t, nil)
	c := connect(a)
	run := b.run(w, "/bin/sh", "-c", script)
	stop := context.Canceled
	var before string
	err := b.b.Output(t.Context(), b.tenant, OutputRequest{Run: run, Stream: "stdout", Follow: true}, func(p Piece) error {
		before += string(p.Content)
		return stop
	})
	if err != stop || before != "one\n" {
		t.Fatalf("%q, %v", before, err)
	}
	c.cut()
	b.until("the worker is away", func() bool { return b.b.connected(b.look(run).Backend) == nil })
	_, _, _, err = b.read(OutputRequest{Run: run, Stream: "stdout", Follow: true})
	refuses(t, "reading while the worker is away", err, domain.BackendUnavailable)
	b.letGo(config, w)
	connect(a)
	after, _, _, err := b.read(OutputRequest{Run: run, Stream: "stdout", From: uint64(len(before)), Follow: true})
	if err != nil || after != "two\nthree\n" {
		t.Errorf("%q, %v", after, err)
	}
	b.closes(run, domain.Succeeded)
}

// forgetful is a backend that has lost some of what it stored, or gives something else instead.
type forgetful struct {
	backend.Adapter
	give func([]byte) ([]byte, error)
}

func (f forgetful) Artifact(ctx context.Context, tenant, sha256 string) ([]byte, error) {
	content, err := f.Adapter.Artifact(ctx, tenant, sha256)
	if err != nil {
		return nil, err
	}
	return f.give(content)
}

// What is gone is said to be missing, and the rest can still be read. Other content is never passed on.
func TestMissingOutput(t *testing.T) {
	for name, damage := range map[string]func([]byte) ([]byte, error){
		"gone":    func([]byte) ([]byte, error) { return nil, domain.Errorf(domain.NotFound, "there is no such artifact") },
		"damaged": func([]byte) ([]byte, error) { return nil, domain.Errorf(domain.Internal, "it does not match") },
		"changed": func(c []byte) ([]byte, error) { return []byte(strings.Repeat("x", len(c))), nil },
		"shorter": func(c []byte) ([]byte, error) { return c[1:], nil },
		"longer":  func(c []byte) ([]byte, error) { return append(c, 'x'), nil },
	} {
		t.Run(name, func(t *testing.T) {
			b := newBench(t, nil)
			a := scripted(t, t.TempDir(), fake.Report(domain.TrustedLocalNone))
			id, _ := b.attach("one", forgetful{a, func(c []byte) ([]byte, error) {
				if c[0] == 'b' { // The second part.
					return damage(c)
				}
				return c, nil
			}})
			run := b.run(b.workspace(id), fake.Loud, "3")
			b.closes(run, domain.Succeeded)
			text, missing, cut, err := b.read(OutputRequest{Run: run, Stream: "stdout", Follow: true})
			want := strings.Repeat("a", backend.MaxPart) + strings.Repeat("c", backend.MaxPart)
			if err != nil || text != want || missing != backend.MaxPart || cut {
				t.Errorf("%d bytes, %d missing, cut %v, %v", len(text), missing, cut, err)
			}
			text, missing, _, err = b.read(OutputRequest{Run: run, Stream: "stdout", From: backend.MaxPart + 10, Follow: true})
			if err != nil || text != want[backend.MaxPart:] || missing != backend.MaxPart-10 {
				t.Errorf("from within: %d bytes, %d missing, %v", len(text), missing, err)
			}
		})
	}
}

// A limit is said to whoever reads, also to one who comes back after the last byte.
func TestCutOutput(t *testing.T) {
	b, a, _, connect, w := realBackend(t, nil)
	connect(a)
	spec := command(w, "/bin/sh", "-c", "i=0; while [ $i -lt 1000 ]; do echo 0123456789; i=$((i+1)); done")
	spec.Limits.OutputBytes = &domain.Limit{Value: 1000}
	r, err := b.b.CreateRun(t.Context(), b.tenant, b.request(spec))
	if err != nil {
		t.Fatal(err)
	}
	b.closes(r.ID, domain.Succeeded)
	q := OutputRequest{Run: r.ID, Stream: "stdout", Follow: true}
	text, missing, cut, err := b.read(q)
	if err != nil || text == "" || !strings.HasPrefix(strings.Repeat("0123456789\n", 1000), text) || len(text) > 1000 || missing != 0 || !cut {
		t.Errorf("%d bytes, %d missing, cut %v, %v", len(text), missing, cut, err)
	}
	q.From = uint64(len(text))
	if rest, _, cut, err := b.read(q); err != nil || rest != "" || !cut {
		t.Errorf("at the end: %q, cut %v, %v", rest, cut, err)
	}
}

// Before output is redacted, nobody sees it where there could be real secrets.
func TestOutputStage(t *testing.T) {
	for _, stage := range []devfile.Stage{"", "prod", "staging"} {
		b, _, _, w := simple(t, func(c *Config) { c.Stage = stage })
		run := b.run(w, "echo", "hello")
		b.closes(run, domain.Succeeded)
		text, _, _, err := b.read(OutputRequest{Run: run, Stream: "stdout"})
		refuses(t, "output in the stage "+string(stage), err, domain.PolicyDenied)
		if text != "" {
			t.Errorf("stage %q shows %q", stage, text)
		}
	}
}

// While the outcome is unknown the worker may still bring the rest.
func TestSettled(t *testing.T) {
	for name, c := range map[string]struct {
		run     statemachine.RunState
		attempt statemachine.AttemptState
		newest  bool
		want    bool
	}{
		"running":                       {statemachine.RunRunning, statemachine.AttemptStarted, true, false},
		"lost":                          {statemachine.RunLost, statemachine.AttemptLost, true, false},
		"finished":                      {statemachine.RunExited, statemachine.AttemptFinished, true, true},
		"not started":                   {statemachine.RunClosed, statemachine.AttemptNotStarted, true, true},
		"unknown":                       {statemachine.RunUnknownOutcome, statemachine.AttemptUnknownOutcome, true, false},
		"unknown and closed":            {statemachine.RunClosed, statemachine.AttemptUnknownOutcome, true, true},
		"an earlier one of a later one": {statemachine.RunUnknownOutcome, statemachine.AttemptFinished, false, true},
	} {
		a := store.Attempt{ID: "a", State: c.attempt}
		r := store.Run{State: c.run, Last: store.Attempt{ID: "b"}}
		if c.newest {
			r.Last = a
		}
		if got := settled(r, a); got != c.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}

// A reader that does nothing for a while holds up neither the program nor another reader.
func TestReadersDoNotWaitForEachOther(t *testing.T) {
	b, _, _, w := simple(t, nil)
	run := b.run(w, fake.Loud, "5")
	hold, held := make(chan struct{}), make(chan error, 1)
	reading := make(chan struct{}, 10)
	go func() {
		held <- b.b.Output(t.Context(), b.tenant, OutputRequest{Run: run, Stream: "stdout", Follow: true}, func(Piece) error {
			reading <- struct{}{}
			<-hold
			return nil
		})
	}()
	select {
	case <-reading:
	case <-time.After(20 * time.Second):
		t.Fatal("nothing to read")
	}
	b.closes(run, domain.Succeeded)
	if text, _, _, err := b.read(OutputRequest{Run: run, Stream: "stdout", Follow: true}); err != nil || len(text) != 5*backend.MaxPart {
		t.Errorf("%d bytes, %v", len(text), err)
	}
	close(hold)
	if err := <-held; err != nil {
		t.Error(err)
	}
}
