package broker

import (
	"bytes"
	"encoding/base64"
	"encoding/hex"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
)

// inputs counts the inputs that are stored for a run.
func (b *bench) inputs(run string) (n int) {
	b.Helper()
	id, err := domain.ParseID(domain.Run, run)
	if err != nil {
		b.Fatal(err)
	}
	if err := b.db.Owner.QueryRow(b.Context(), "SELECT count(*) FROM runtime.run_inputs WHERE run_id=$1", [16]byte(id)).Scan(&n); err != nil {
		b.Fatal(err)
	}
	return n
}

// The input reaches the program, and is deleted with the end after which nobody can need it.
func TestInputIsKeptWhileItIsNeeded(t *testing.T) {
	b, _, _, w := simple(t, nil)
	input := []byte("synthetic input\n")
	good := b.runs(command(w, "cat"), input)
	b.closes(good, domain.Succeeded)
	if text, _, _, err := b.read(OutputRequest{Run: good, Stream: "stdout"}); err != nil || text != string(input) {
		t.Errorf("%q, %v", text, err)
	}
	if n := b.inputs(good); n != 0 {
		t.Error("the input of a run that succeeded is still there")
	}

	// After a failure another attempt gets the same input.
	bad := b.runs(command(w, fake.Fails), input)
	first := b.closes(bad, domain.Failed).Last
	if n := b.inputs(bad); n != 1 {
		t.Fatalf("%d inputs of a run that can be resumed", n)
	}
	if _, err := b.resume(bad, first.ID); err != nil {
		t.Fatal(err)
	}
	b.until("the second attempt has ended", func() bool {
		r := b.look(bad)
		return r.Last.ID != first.ID && r.State == statemachine.RunClosed
	})
	if r := b.look(bad); r.Last.Exit == nil {
		t.Errorf("the second attempt did not start: %+v", r)
	}
	if n := b.inputs(bad); n != 1 {
		t.Errorf("%d inputs after the second attempt", n)
	}
	if _, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0); err != nil {
		t.Fatal(err)
	}
	b.spaceIs(w, statemachine.WorkspaceTerminated)
	if n := b.inputs(bad); n != 0 {
		t.Error("the input is still there although its workspace is gone")
	}
}

// A workspace that is being removed gets no other attempt, so the input goes at once, and not when a worker has
// done its part.
func TestInputGoesBeforeTheWorkspace(t *testing.T) {
	b, a, c, w := simple(t, nil)
	run := b.runs(command(w, fake.Fails), []byte("synthetic input\n"))
	b.closes(run, domain.Failed)
	c.cut()
	b.attach("one", newStuck(a, w, false)) // It refuses the removal.
	if n := b.inputs(run); n != 1 {
		t.Fatalf("%d inputs of a run that can be resumed", n)
	}
	_, err := b.b.DestroyWorkspace(t.Context(), b.tenant, w, 0)
	refuses(t, "a removal that fails", err, domain.Internal)
	b.spaceIs(w, statemachine.WorkspaceTerminating)
	if n := b.inputs(run); n != 0 {
		t.Error("the input stays for as long as the workspace cannot be removed")
	}
}

// Nor does a workspace whose directory may not be used any more. That cannot be taken back.
func TestInputGoesWithThePermission(t *testing.T) {
	b, a, _, connect, w := realBackend(t, nil)
	connect(a)
	run := b.runs(command(w, "/bin/cat", "no-such-file"), []byte("synthetic input\n"))
	b.closes(run, domain.Failed)
	if n := b.inputs(run); n != 1 {
		t.Fatalf("%d inputs of a run that can be resumed", n)
	}
	space, _, err := b.b.Workspace(t.Context(), b.tenant, w)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.b.RevokeRoot(t.Context(), b.tenant, space.Authorization, "svc_test"); err != nil {
		t.Fatal(err)
	}
	if n := b.inputs(run); n != 0 {
		t.Error("the input stays although no attempt can start")
	}
}

// A run whose input is not there ends, and is not tried for ever.
func TestInputThatIsMissing(t *testing.T) {
	b, a, c, w := simple(t, nil)
	c.cut()
	b.until("the worker is gone", func() bool { return b.b.connected(b.backendID()) == nil })
	run := b.runs(command(w, "cat"), []byte("synthetic input\n"))
	if _, err := b.db.Owner.Exec(t.Context(), "DELETE FROM runtime.run_inputs"); err != nil {
		t.Fatal(err)
	}
	b.attach("one", a)
	if r := b.closes(run, ""); r.Reason != domain.Internal || r.Last.State != statemachine.AttemptNotStarted {
		t.Errorf("%+v", r)
	}
	if len(a.Starts()) != 0 {
		t.Error("it started without its input")
	}
}

// said keeps what is logged.
type said struct {
	mu   sync.Mutex
	text bytes.Buffer
}

func (s *said) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.text.Write(p)
}

func (s *said) all() []byte {
	s.mu.Lock()
	defer s.mu.Unlock()
	return bytes.Clone(s.text.Bytes())
}

// The input is in its table and goes to the program. It is in no log, event, error, artifact or file of the
// worker, whether the program runs, ends, fails, does not start or is refused.
func TestInputIsNowhereElse(t *testing.T) {
	var logged said
	log := slog.New(slog.NewJSONHandler(&logged, &slog.HandlerOptions{Level: slog.LevelDebug}))
	b, first, config, connect, w := realBackend(t, func(c *Config) { c.Log = log })
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	config.Log = log
	a, err := local.New(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	connect(a)

	canary := "canary-" + newKey()
	input := []byte(canary + "\n")
	whole := canary[:len(canary)/3*3] // Base64 of this is a part of base64 of the input.
	forms := []string{canary, hex.EncodeToString([]byte(canary)), base64.StdEncoding.EncodeToString([]byte(whole)), base64.URLEncoding.EncodeToString([]byte(whole))}
	holds := func(content []byte, what ...string) bool {
		return slices.ContainsFunc(what, func(s string) bool { return bytes.Contains(content, []byte(s)) })
	}
	// The tables whose rows hold one of these texts. A row as text has bytes in hexadecimal form.
	tables := func(what ...string) (found []string) {
		t.Helper()
		rows, err := b.db.Owner.Query(t.Context(), "SELECT tablename::text FROM pg_tables WHERE schemaname='runtime' ORDER BY 1")
		if err != nil {
			t.Fatal(err)
		}
		names, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil || len(names) < 8 {
			t.Fatalf("%v, %v", names, err)
		}
		for _, name := range names {
			var there bool
			query := "SELECT EXISTS(SELECT FROM runtime." + pgx.Identifier{name}.Sanitize() + " x WHERE EXISTS(SELECT FROM unnest($1::text[]) s WHERE strpos(x::text,s)>0))"
			if err := b.db.Owner.QueryRow(t.Context(), query, what).Scan(&there); err != nil {
				t.Fatal(name, err)
			}
			if there {
				found = append(found, name)
			}
		}
		return found
	}
	// The files of the worker and of the workspace that hold one of these texts.
	files := func(what ...string) (found []string) {
		t.Helper()
		for _, root := range []string{config.State, config.Roots[0]} {
			err := filepath.WalkDir(root, func(path string, e fs.DirEntry, err error) error {
				if err != nil || !e.Type().IsRegular() {
					return nil // Gone in the meantime, or a socket.
				}
				if content, err := os.ReadFile(path); err == nil && holds(content, what...) {
					found = append(found, path)
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
		}
		return found
	}
	nowhere := func(when string, want ...string) {
		t.Helper()
		if found := tables(forms...); !slices.Equal(found, want) {
			t.Errorf("%s: the input is in the tables %v instead of %v", when, found, want)
		}
		if found := files(forms...); len(found) != 0 {
			t.Errorf("%s: the input is in the files %v", when, found)
		}
		if holds(logged.all(), forms...) {
			t.Errorf("%s: the input is in a log", when)
		}
	}

	dir := filepath.Join(config.Roots[0], w)
	long := b.runs(inShell(w, "cat >/dev/null; echo done >has-read; exec sleep 300"), input)
	b.until("the program has read its input", func() bool {
		content, err := os.ReadFile(filepath.Join(dir, "has-read"))
		return err == nil && len(content) > 0
	})
	if len(files(long)) == 0 {
		t.Error("the search finds not even the ID of the run in the files of the worker")
	}
	nowhere("while it runs", "run_inputs")
	if _, err := b.b.CancelRun(t.Context(), b.tenant, long, domain.Terminate, "svc_test"); err != nil {
		t.Fatal(err)
	}
	b.closes(long, domain.Killed)

	good := b.runs(command(w, "/usr/bin/wc", "-c"), input)
	b.closes(good, domain.Succeeded)
	if text, _, _, err := b.read(OutputRequest{Run: good, Stream: "stdout"}); err != nil || strings.TrimSpace(text) != strconv.Itoa(len(input)) {
		t.Errorf("the program got something else: %q, %v", text, err)
	}
	b.closes(b.runs(command(w, "/bin/cat", "no-such-file"), input), domain.Failed)
	if err := os.WriteFile(filepath.Join(dir, "broken"), []byte{0, 1, 2, 3}, 0o755); err != nil {
		t.Fatal(err)
	}
	broken := b.runs(command(w, "./broken"), input)
	b.closes(broken, "")

	// Refused by the broker, and by the worker that gets something else than was approved.
	spec := command(w, "/bin/cat")
	spec.Command.Input = domain.NewInput([]byte("approved"))
	q := b.request(spec)
	q.Input = input
	_, err = b.b.CreateRun(t.Context(), b.tenant, q)
	refuses(t, "another input than the approved one", err, domain.Invalid)
	texts := []string{err.Error()}
	if spec, err = spec.Normalize(); err != nil {
		t.Fatal(err)
	}
	hash, err := spec.Hash()
	if err != nil {
		t.Fatal(err)
	}
	_, err = a.StartRun(t.Context(), domain.StartRequest{
		Tenant: b.tenant, Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1, Spec: spec, SpecHash: hash, Input: input,
	})
	refuses(t, "another input at the worker", err, domain.Invalid)
	for _, text := range append(texts, err.Error()) {
		if holds([]byte(text), forms...) {
			t.Errorf("the input is in the error %q", text)
		}
	}
	nowhere("at the end", "run_inputs") // Of the runs that can be resumed.

	// The search has to find what is there, or it says nothing.
	if found := tables("run.process.started"); !slices.Contains(found, "run_events") || !slices.Contains(found, "outbox_events") {
		t.Errorf("the search finds the events in %v", found)
	}
	if !holds(logged.all(), broken) || !holds(logged.all(), "backend connected") {
		t.Errorf("the broker or the worker has logged nothing: %s", logged.all())
	}
}

// Whatever was not approved like this does not start, and nothing of it is stored.
func TestInputAndShellAreRefused(t *testing.T) {
	b, a, _, w := simple(t, nil)
	refused := func(name string, q RunRequest, want domain.Code) {
		t.Helper()
		_, err := b.b.CreateRun(t.Context(), b.tenant, q)
		refuses(t, name, err, want)
	}
	spec := command(w, "cat")
	spec.Command.Input = domain.NewInput([]byte("approved"))
	for name, input := range map[string][]byte{"no input": nil, "another input": []byte("Approved"), "a longer input": []byte("approved.")} {
		q := b.request(spec)
		q.Input = input
		refused(name, q, domain.Invalid)
	}
	q := b.request(command(w, "cat"))
	q.Input = []byte("approved")
	refused("an input that the spec does not name", q, domain.Invalid)
	q = b.request(spec)
	q.Input = []byte("other")
	q.Spec.Command.Input = domain.NewInput(q.Input)
	refused("an input with its own hash, and the decision about another one", q, domain.DecisionRequired)

	refused("a shell without the mark", b.request(inShell(w, "true")), domain.PolicyDenied)
	for _, change := range []func(*domain.Command){
		func(c *domain.Command) { c.Script = "false" },
		func(c *domain.Command) { c.Shell = "/bin/bash" },
		func(c *domain.Command) { *c = domain.Command{Argv: []string{"/bin/sh", "-c", "true"}} },
	} {
		q := b.request(inShell(w, "true"))
		b.allowShell(q.Decision)
		change(&q.Spec.Command)
		refused("another command than the approved one", q, domain.DecisionRequired)
	}
	// An installation is a command like any other: it needs a decision about exactly this one (FR-TRM-004).
	install := []string{"npm", "install", "made-up-package"}
	q = b.request(command(w, "npm", "test"))
	q.Spec.Command.Argv = install
	refused("an installation with the decision about another command", q, domain.DecisionRequired)
	q = b.request(command(w, install...))
	q.Decision = ""
	refused("an installation without a decision", q, domain.DecisionRequired)
	q = b.request(inShell(w, "npm test"))
	b.allowShell(q.Decision)
	q.Spec.Command.Script += " && npm install made-up-package"
	refused("a script that installs something since", q, domain.DecisionRequired)
	for _, name := range []string{"HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL", "LD_PRELOAD", "lower"} {
		s := command(w, "env")
		s.Command.Environment = map[string]string{name: "x"}
		refused(name, b.request(s), domain.Invalid)
	}
	var rows int
	if err := b.db.Owner.QueryRow(t.Context(), "SELECT (SELECT count(*) FROM runtime.runs)+(SELECT count(*) FROM runtime.run_inputs)").Scan(&rows); err != nil || rows != 0 {
		t.Errorf("%d rows, %v", rows, err)
	}
	once(t, a)
}

// Another attempt of a script needs a mark of its own: the one of the first decision does not count.
func TestResumeNeedsTheMarkAgain(t *testing.T) {
	b, _, c, w := simple(t, nil)
	c.cut()
	b.until("the worker is gone", func() bool { return b.b.connected(b.backendID()) == nil })
	spec := inShell(w, "true")
	run := b.runs(spec, nil)
	first := b.closes(run, "").Last // Nobody was there to start it.
	hash := b.look(run).SpecHash
	decision := b.decide(policy.ResumeRun, run, hash)
	_, err := b.b.ResumeRun(t.Context(), b.tenant, run, first.ID, decision)
	refuses(t, "a resume without the mark", err, domain.PolicyDenied)
	b.allowShell(decision)
	if _, err := b.b.ResumeRun(t.Context(), b.tenant, run, first.ID, decision); err != nil {
		t.Error(err)
	}
}
