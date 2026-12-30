package broker

import (
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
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
