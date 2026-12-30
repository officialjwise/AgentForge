package local

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	osexec "os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/attemptlog"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
)

// This test program is also the supervisor of what it starts.
func TestMain(m *testing.M) {
	supervisor.Handle()
	os.Exit(m.Run())
}

func directory(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func adapter(t *testing.T, config Config) *Adapter {
	t.Helper()
	a, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	return a
}

func workspace(t *testing.T, a *Adapter) domain.WorkspaceSpec {
	t.Helper()
	spec := domain.WorkspaceSpec{
		ID: domain.NewID(domain.Workspace), Tenant: domain.NewID(domain.Tenant), Trust: domain.Trusted, LocalRoot: a.config.Roots[0],
	}
	if err := a.CreateWorkspace(t.Context(), spec); err != nil {
		t.Fatal(err)
	}
	return spec
}

// inShell makes the command of a spec a script.
func inShell(script string) func(*domain.RunSpec) {
	return func(s *domain.RunSpec) {
		s.Command.Mode, s.Command.Shell, s.Command.Script, s.Command.Argv = domain.ByShell, "/bin/sh", script, nil
	}
}

func start(t *testing.T, a *Adapter, w domain.WorkspaceSpec, change func(*domain.RunSpec), argv ...string) domain.StartRequest {
	t.Helper()
	spec := domain.RunSpec{
		WorkspaceID: w.ID, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone, Command: domain.Command{Argv: argv},
	}
	if change != nil {
		change(&spec)
	}
	hash, err := spec.Hash()
	if err != nil {
		t.Fatal(err)
	}
	req := domain.StartRequest{
		Tenant: w.Tenant, Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1, Spec: spec, SpecHash: hash,
	}
	if _, err := a.StartRun(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	return req
}

// events returns all events of an attempt and its output. No byte may be missing or counted twice, also
// across a restart of the worker.
func events(t *testing.T, a *Adapter, req domain.StartRequest) (all []domain.AttemptEvent, output string) {
	t.Helper()
	stream, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	position := map[string]uint64{}
	for e := range stream {
		all = append(all, e)
		if e.Kind == domain.OutputRecorded {
			if e.Offset != position[e.Stream] {
				t.Errorf("%s goes on at %d and not at %d", e.Stream, e.Offset, position[e.Stream])
			}
			position[e.Stream] = e.Offset + e.Length
		}
		if e.Kind == domain.OutputRecorded && e.Artifact != nil {
			content, err := a.Artifact(t.Context(), req.Tenant, e.Artifact.SHA256)
			if err != nil {
				t.Fatal(err)
			}
			output += string(content)
		}
	}
	return all, output
}

// Redaction does not find every secret, so nothing runs where there could be real ones.
func TestStage(t *testing.T) {
	for _, stage := range []devfile.Stage{"", "prod", "production", "staging", "Test"} {
		if _, err := New(Config{Stage: stage, State: t.TempDir(), Roots: []string{directory(t)}}); !domain.Is(err, domain.PolicyDenied) {
			t.Errorf("stage %q: %v", stage, err)
		}
	}
	adapter(t, Config{Stage: "dev", State: t.TempDir(), Roots: []string{directory(t)}})
}

func TestRoots(t *testing.T) {
	root := directory(t)
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	file := filepath.Join(root, "file")
	inner := filepath.Join(root, "inner")
	for _, err := range []error{os.Symlink(root, link), os.WriteFile(file, nil, 0o600), os.Mkdir(inner, 0o700)} {
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, bad := range []string{"", ".", "relative", "/", home, filepath.Dir(home), home + "/", root + "/../" + filepath.Base(root),
		link, file, filepath.Join(root, "missing")} {
		if _, err := New(Config{Stage: "test", State: t.TempDir(), Roots: []string{bad}}); !domain.Is(err, domain.LocalRootNotAuthorized) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if _, err := New(Config{Stage: "test", State: t.TempDir()}); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("no root: %v", err)
	}
	if _, err := New(Config{Stage: "test", State: inner, Roots: []string{root}}); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("state in a root: %v", err)
	}
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{inner}})
	spec := domain.WorkspaceSpec{ID: domain.NewID(domain.Workspace), Tenant: domain.NewID(domain.Tenant), Trust: domain.Trusted}
	for _, other := range []string{"", root, home, inner + "/", inner + "/x"} {
		spec.LocalRoot = other
		if err := a.CreateWorkspace(t.Context(), spec); !domain.Is(err, domain.LocalRootNotAuthorized) {
			t.Errorf("a root of the caller's choice, %q: %v", other, err)
		}
	}
}

// Destroying removes what this worker made, and nothing else.
func TestDestroyKeepsWhatIsNotOurs(t *testing.T) {
	root, outside := directory(t), directory(t)
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{root}})
	spec := domain.WorkspaceSpec{ID: domain.NewID(domain.Workspace), Tenant: domain.NewID(domain.Tenant), Trust: domain.Trusted, LocalRoot: root}
	foreign := filepath.Join(root, spec.ID)
	if err := os.Mkdir(foreign, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := a.CreateWorkspace(t.Context(), spec); !domain.Is(err, domain.PathConflict) {
		t.Errorf("a directory that exists is adopted: %v", err)
	}
	if r, err := a.DestroyWorkspace(t.Context(), spec.ID); err != nil || len(r.Removed) != 0 {
		t.Errorf("%+v %v", r, err)
	}
	if _, err := os.Stat(foreign); err != nil {
		t.Error("a directory of somebody else was removed")
	}

	w := workspace(t, a)
	precious := filepath.Join(outside, "precious")
	if err := os.WriteFile(precious, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, w.ID, "link")); err != nil {
		t.Fatal(err)
	}
	if r, err := a.DestroyWorkspace(t.Context(), w.ID); err != nil || len(r.Removed) != 1 {
		t.Errorf("%+v %v", r, err)
	}
	if _, err := os.Stat(precious); err != nil {
		t.Error("the removal followed a link")
	}
	if _, err := os.Lstat(filepath.Join(root, w.ID)); err == nil {
		t.Error("the workspace is still there")
	}
}

func TestEnvironment(t *testing.T) {
	t.Setenv("AGENTFORGE_SECRET", "canary-value")
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	req := start(t, a, workspace(t, a), func(s *domain.RunSpec) { s.Command.Environment = map[string]string{"NAME": "value"} }, "env")
	_, output := events(t, a, req)
	names := map[string]bool{}
	for line := range strings.Lines(output) {
		name, _, _ := strings.Cut(line, "=")
		names[name] = true
	}
	if strings.Contains(output, "canary-value") || !names["NAME"] || len(names) != 5 {
		t.Errorf("%q", output)
	}
	if home, _ := os.UserHomeDir(); strings.Contains(output, "HOME="+home+"\n") {
		t.Error("the process has the home directory of the user")
	}
}

// A shell is one whatever it is called, and without the mode shell it does not run.
func TestShellNeedsItsMode(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	dir := filepath.Join(w.LocalRoot, w.ID)
	ends := func(change func(*domain.RunSpec), argv ...string) (domain.AttemptEvent, string) {
		t.Helper()
		all, output := events(t, a, start(t, a, w, change, argv...))
		return all[len(all)-1], output
	}
	refuses := func(name string, last domain.AttemptEvent, want domain.Code) {
		t.Helper()
		if last.Kind != domain.NotStarted || last.ReasonCode != want {
			t.Errorf("%s: %+v", name, last)
		}
	}
	found := 0
	for _, folder := range a.config.Path {
		for _, name := range shellNames {
			path := filepath.Join(folder, name)
			if info, err := os.Stat(path); err != nil || info.Mode()&0o111 == 0 {
				continue
			}
			found++
			for _, argv0 := range []string{name, path} {
				last, _ := ends(nil, argv0, "-c", "true")
				refuses(argv0, last, domain.PolicyDenied)
			}
		}
	}
	if found == 0 {
		t.Fatal("this machine has no shell to try")
	}
	// Under another name, by a link in one of the folders for programs.
	folder := directory(t)
	if err := os.Symlink("/bin/sh", filepath.Join(folder, "innocent")); err != nil {
		t.Fatal(err)
	}
	other := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Path: []string{folder, "/bin", "/usr/bin"}})
	space := workspace(t, other)
	all, _ := events(t, other, start(t, other, space, nil, "innocent", "-c", "true"))
	refuses("a link to a shell", all[len(all)-1], domain.PolicyDenied)

	// One that this backend offers counts wherever it lies and whatever it is called.
	strange := filepath.Join(directory(t), "strange")
	if err := os.WriteFile(strange, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	other = adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Path: []string{filepath.Dir(strange)}, Shells: []string{strange}})
	all, _ = events(t, other, start(t, other, workspace(t, other), nil, "strange"))
	refuses("an offered shell with a name of its own", all[len(all)-1], domain.PolicyDenied)

	// In the mode shell the script is one argument, whatever it looks like.
	last, output := ends(inShell("printf '%s|' \"$#\" 'a  b' \"$NAME\"; pwd"))
	if last.Kind != domain.ProcessExited || last.Exit.Code != 0 || output != "0|a  b||"+dir+"\n" {
		t.Errorf("%+v, %q", last, output)
	}
	// As an option, "-e; echo right" would be refused by the shell. As a script, its first command is not found.
	if last, output := ends(inShell("-e; echo right")); last.Kind != domain.ProcessExited || last.Exit.Code != 0 || !strings.Contains(output, "right\n") {
		t.Errorf("a script that looks like options: %+v, %q", last, output)
	}
	last, _ = ends(func(s *domain.RunSpec) { inShell("true")(s); s.Command.Shell = "/bin/zsh" })
	refuses("a shell that is not offered", last, domain.PolicyDenied)
	few := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Shells: []string{"/bin/agentforge-no-such-shell"}})
	all, _ = events(t, few, start(t, few, workspace(t, few), func(s *domain.RunSpec) { inShell("true")(s); s.Command.Shell = "/bin/agentforge-no-such-shell" }))
	refuses("a shell that is not there", all[len(all)-1], domain.NotFound)
}

func TestPrograms(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	dir := filepath.Join(w.LocalRoot, w.ID)
	outside := filepath.Join(directory(t), "tool")
	for path, mode := range map[string]os.FileMode{filepath.Join(dir, "tool"): 0o755, filepath.Join(dir, "text"): 0o644, outside: 0o755} {
		if err := os.WriteFile(path, []byte("#!/bin/sh\npwd\n"), mode); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "sneaky")); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		argv0, in string
		started   bool
	}{
		"plain":            {"pwd", "sub", true},
		"absolute":         {"/bin/pwd", "", true},
		"of workspace":     {"./tool", "", true},
		"in workspace":     {"sub/../tool", "", false},
		"not executable":   {"sub/text", "", false},
		"plain, own":       {"tool", "", false}, // Not looked up in the workspace.
		"outside":          {outside, "", false},
		"through a link":   {"sub/../sneaky", "", false},
		"no such folder":   {"pwd", "missing", false},
		"folder is a file": {"pwd", "text", false},
	} {
		req := start(t, a, w, func(s *domain.RunSpec) { s.Command.WorkingDirectory = c.in }, c.argv0)
		all, output := events(t, a, req)
		last := all[len(all)-1]
		if started := last.Kind == domain.ProcessExited; started != c.started {
			t.Errorf("%s: %+v", name, last)
		}
		if c.started && !strings.HasSuffix(strings.TrimSpace(output), filepath.Join(w.ID, c.in)) {
			t.Errorf("%s ran in %q", name, output)
		}
	}
	if err := os.Rename(filepath.Join(dir, "tool"), filepath.Join(dir, "sub", "tool")); err != nil {
		t.Fatal(err)
	}
	if all, _ := events(t, a, start(t, a, w, nil, "sub/tool")); all[len(all)-1].Kind != domain.ProcessExited {
		t.Errorf("a program of the workspace: %+v", all)
	}
}

// A program with the rights of its owner is not started, wherever it lies.
func TestSetuidProgram(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	path := filepath.Join(w.LocalRoot, w.ID, "tool")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	for mode, refused := range map[os.FileMode]bool{0o755: false, 0o755 | os.ModeSetuid: true, 0o755 | os.ModeSetgid: true} {
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode() != mode {
			t.Fatalf("the system set %v and not %v", info.Mode(), mode)
		}
		all, _ := events(t, a, start(t, a, w, nil, "./tool"))
		last := all[len(all)-1]
		if got := last.Kind == domain.NotStarted && last.ReasonCode == domain.PolicyDenied; got != refused {
			t.Errorf("%v: %+v", mode, last)
		}
	}
}

// Where nobody sees a child that left the group, the report of a run that ended normally says so too.
func TestReportNamesWhatNobodySees(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	req := start(t, a, workspace(t, a), nil, "true")
	events(t, a, req)
	r, err := a.Cleanup(t.Context(), req.Run)
	if err != nil {
		t.Fatal(err)
	}
	said := slices.ContainsFunc(r.Retained, func(i domain.CleanupItem) bool { return i.Kind == "process_outside_group" })
	if said == supervisor.SeesAll {
		t.Errorf("%+v", r)
	}
}

func TestOutputLimitAndArtifacts(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	req := start(t, a, w, func(s *domain.RunSpec) { s.Limits.OutputBytes = &domain.Limit{Value: 100000, Required: true} },
		"head", "-c", "150000", "/dev/zero")
	all, output := events(t, a, req)
	exit := all[len(all)-1].Exit
	whole := all[len(all)-2]
	// A quarter of the limit stays reserved for the other output.
	if len(output) != 75000 || !exit.OutputTruncated || whole.Kind != domain.ArtifactCreated || whole.Artifact.Size != 75000 {
		t.Errorf("%d bytes, %+v, %+v", len(output), exit, whole)
	}
	spec := domain.RunSpec{WorkspaceID: w.ID, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone, Command: domain.Command{Argv: []string{"true"}}}
	spec.Limits.OutputBytes = &domain.Limit{Value: maxOutput + 1}
	hash, _ := spec.Hash()
	_, err := a.StartRun(t.Context(), domain.StartRequest{Tenant: w.Tenant, Run: "r", Attempt: "a", Token: 1, Spec: spec, SpecHash: hash})
	if !domain.Is(err, domain.CapabilityUnsatisfied) {
		t.Errorf("more output than is kept: %v", err)
	}
}

// slow makes the time before a process starts long enough for a cancel.
type slow struct{ reached, go_ chan struct{} }

func (s slow) Start(spec exec.Spec, o exec.Observer) (exec.Process, error) {
	close(s.reached)
	<-s.go_
	return supervisor.Executor{}.Start(spec, o)
}

// A cancel that comes before the program runs means that it never does.
func TestCancelWhileStarting(t *testing.T) {
	s := slow{make(chan struct{}), make(chan struct{})}
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Executor: s})
	w := workspace(t, a)
	req := start(t, a, w, nil, "touch", "ran")
	<-s.reached
	// It has to return although the start is still under way.
	if err := a.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Graceful}); err != nil {
		t.Fatal(err)
	}
	close(s.go_)
	all, _ := events(t, a, req)
	if last := all[len(all)-1]; last.Kind != domain.NotStarted || !last.Cancelled {
		t.Errorf("%+v", last)
	}
	if _, err := os.Lstat(filepath.Join(w.LocalRoot, w.ID, "ran")); err == nil {
		t.Error("the program ran after its cancel")
	}
}

// late is an executor that a cancel overtakes when the program runs already.
type late struct{ reached, go_ chan struct{} }

func (l late) Start(spec exec.Spec, o exec.Observer) (exec.Process, error) {
	p, err := supervisor.Executor{}.Start(spec, o)
	close(l.reached)
	<-l.go_
	return p, err
}

// One that comes after the program runs, and before the worker knows it, is not lost either.
func TestCancelJustAfterStart(t *testing.T) {
	l := late{make(chan struct{}), make(chan struct{})}
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Executor: l})
	req := start(t, a, workspace(t, a), nil, "sleep", "30")
	<-l.reached
	if err := a.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate}); err != nil {
		t.Fatal(err)
	}
	close(l.go_)
	all, _ := events(t, a, req)
	if last := all[len(all)-1]; last.Exit == nil || last.Exit.Result() != domain.Killed {
		t.Errorf("%+v", last)
	}
}

// broken is an executor that fails, or loses its program if it is ErrUnknown.
type broken struct{ err error }

func (b broken) Start(exec.Spec, exec.Observer) (exec.Process, error) { return nil, b.err }

// The event of a start that failed has a code only. The log of the worker says which run it was, and why.
func TestReasonIsInTheLog(t *testing.T) {
	for _, reason := range []error{errors.New("the disk is made of cheese"), exec.ErrUnknown} {
		var log bytes.Buffer
		a := adapter(t, Config{
			Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Executor: broken{reason}, Log: slog.New(slog.NewJSONHandler(&log, nil)),
		})
		req := start(t, a, workspace(t, a), nil, "echo", "text-that-belongs-in-no-log")
		events(t, a, req) // Until the last one, so nothing is written to the log any more.
		text := log.String()
		if strings.Count(text, "\n") != 1 || !strings.Contains(text, req.Run) || !strings.Contains(text, req.Attempt) || !strings.Contains(text, reason.Error()) {
			t.Errorf("%v: %q", reason, text)
		}
		if strings.Contains(text, "belongs-in-no-log") {
			t.Errorf("the log has the command: %q", text)
		}
	}
}

// When nobody can say what became of a program, the events end without a result and nothing invents one.
func TestLostProgram(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}, Executor: broken{exec.ErrUnknown}})
	req := start(t, a, workspace(t, a), nil, "true")
	all, _ := events(t, a, req)
	if len(all) != 1 || all[0].Kind != domain.Prepared {
		t.Errorf("%+v", all)
	}
	if s, err := a.Attempt(t.Context(), req.Run, req.Attempt); err != nil || s.Phase != domain.PhaseIndeterminate {
		t.Errorf("%+v %v", s, err)
	}
	if _, err := a.ResumeRun(t.Context(), following(req)); !domain.Is(err, domain.OutcomeUnknown) {
		t.Errorf("a second program beside one that may still run: %v", err)
	}
}

// The home and the temporary folder of a run are its own and go with it.
func TestHomeGoesWithTheRun(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	req := start(t, a, workspace(t, a), inShell(`echo x >"$HOME/file" && echo x >"$TMPDIR/file" && echo "$HOME" && echo "$TMPDIR"`))
	all, output := events(t, a, req)
	if e := all[len(all)-1].Exit; e == nil || e.Code != 0 {
		t.Fatalf("%+v", all[len(all)-1])
	}
	folders := strings.Fields(output)
	if len(folders) != 2 {
		t.Fatalf("%q", output)
	}
	for _, folder := range folders {
		if !within(a.config.State, folder) {
			t.Errorf("%s is not in the folder of the worker", folder)
		}
		if _, err := os.Lstat(folder); err == nil {
			t.Errorf("%s is still there", folder)
		}
	}
}

// Removing a large tree takes long. A stop of another run does not wait for it.
func TestStopDuringRemoval(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	req := start(t, a, workspace(t, a), nil, "sleep", "30")
	a.changing.Lock() // As DestroyWorkspace has it while it removes.
	defer a.changing.Unlock()
	stopped := make(chan error, 1)
	go func() {
		stopped <- a.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
	}()
	select {
	case err := <-stopped:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the stop waits")
	}
	if all, _ := events(t, a, req); all[len(all)-1].Exit == nil && !all[len(all)-1].Cancelled {
		t.Errorf("%+v", all[len(all)-1])
	}
}

// A cleanup of a run that has not ended does not wait for it either. The broker asks for one when it does
// not know what became of the run, and passes no stop on before it has the answer.
func TestCleanupDuringRemoval(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	req := start(t, a, workspace(t, a), nil, "sleep", "30")
	a.changing.Lock()
	defer a.changing.Unlock()
	answered := make(chan error, 1)
	go func() {
		_, err := a.Cleanup(t.Context(), req.Run)
		answered <- err
	}()
	select {
	case err := <-answered:
		if !domain.Is(err, domain.Conflict) {
			t.Errorf("a cleanup of a run that has not ended: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the cleanup waits")
	}
}

// following is a resume of the run of req.
func following(req domain.StartRequest) domain.StartRequest {
	req.Previous, req.Attempt, req.Token = req.Attempt, domain.NewID(domain.Attempt), req.Token+1
	return req
}

// journaled returns what the journal of a worker says about an attempt.
func journaled(t *testing.T, a *Adapter, req domain.StartRequest) attemptlog.Attempt {
	t.Helper()
	all := a.log.Attempts(func(at attemptlog.Attempt) bool { return at.ID == req.Attempt })
	if len(all) != 1 {
		t.Fatalf("%+v", all)
	}
	return all[0]
}

// crash starts a program and lets the worker crash as soon as its start is recorded: from then on nothing
// reaches the journal. The adapter still ends the program if the test fails.
func crash(t *testing.T, config Config, script string) (a *Adapter, w domain.WorkspaceSpec, req domain.StartRequest) {
	t.Helper()
	a, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	w = workspace(t, a)
	req = start(t, a, w, inShell(script))
	stream, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	for e := range stream {
		if e.Kind == domain.ProcessStarted {
			break
		}
	}
	if err := a.log.Close(); err != nil {
		t.Fatal(err)
	}
	return a, w, req
}

// touch makes a file in a workspace, for which a program waits.
func touch(t *testing.T, w domain.WorkspaceSpec, name string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(w.LocalRoot, w.ID, name), nil, 0o600); err != nil {
		t.Fatal(err)
	}
}

func awaits(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(20 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("never happened: " + what)
		}
	}
}

// A worker that comes back while the program runs goes on with it: the output has no gap, and the result
// is the true one.
func TestWorkerComesBackToRunningProgram(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	_, w, req := crash(t, config, "echo before; while [ ! -e go ]; do sleep 0.02; done; echo after; exit 3")
	b := adapter(t, config)
	if s, err := b.Attempt(t.Context(), req.Run, req.Attempt); err != nil || s.Phase != domain.PhaseRunning {
		t.Fatalf("%+v %v", s, err)
	}
	if s, err := b.StartRun(t.Context(), req); err != nil || s.Phase != domain.PhaseRunning {
		t.Errorf("the same start again: %+v %v", s, err)
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); !domain.Is(err, domain.Conflict) {
		t.Errorf("a second program beside the first: %v", err)
	}
	if _, err := b.Cleanup(t.Context(), req.Run); !domain.Is(err, domain.Conflict) {
		t.Errorf("a cleanup while it runs: %v", err)
	}
	touch(t, w, "go")
	all, output := events(t, b, req)
	last := all[len(all)-1]
	if output != "before\nafter\n" || last.Exit == nil || last.Exit.Code != 3 || last.Exit.Cause != domain.BySelf || !last.Recovered {
		t.Errorf("%q %+v", output, last)
	}
	if all[1].Kind != domain.ProcessStarted || all[1].Recovered {
		t.Errorf("the start was seen by the worker itself: %+v", all[1])
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); err != nil {
		t.Errorf("a resume after its end: %v", err)
	}
}

// It can stop the program too, also if it was started without the root of the workspace.
func TestWorkerComesBackAndStops(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	_, _, req := crash(t, config, "exec sleep 600")
	config.Roots = []string{directory(t)}
	b := adapter(t, config)
	if err := b.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate}); err != nil {
		t.Fatal(err)
	}
	all, _ := events(t, b, req)
	if last := all[len(all)-1]; last.Exit == nil || last.Exit.Result() != domain.Killed || !last.Recovered {
		t.Errorf("%+v", last)
	}
	if r, err := b.Cleanup(t.Context(), req.Run); err != nil || len(r.Removed) != 1 ||
		slices.ContainsFunc(r.Retained, func(i domain.CleanupItem) bool { return i.Reason == "may_still_run" }) {
		t.Errorf("%+v %v", r, err)
	}
}

// The program ends while no worker is there. The next one has its result from the record before anybody can
// ask, with the whole output.
func TestProgramEndsWithoutWorker(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	a, w, req := crash(t, config, "echo before; while [ ! -e go ]; do sleep 0.02; done; echo after; exit 3")
	touch(t, w, "go")
	awaits(t, "the result is recorded", func() bool {
		f, err := supervisor.ReadRecord(a.folder(req.Attempt), req.Run, req.Attempt)
		return err == nil && f.Result != nil
	})
	b := adapter(t, config)
	if s, err := b.Attempt(t.Context(), req.Run, req.Attempt); err != nil || s.Phase != domain.PhaseFinished {
		t.Fatalf("%+v %v", s, err)
	}
	all, output := events(t, b, req)
	last := all[len(all)-1]
	if output != "before\nafter\n" || last.Exit == nil || last.Exit.Code != 3 || !last.Recovered {
		t.Errorf("%q %+v", output, last)
	}
	b.Close()
	c := adapter(t, config) // The answer stays the same, and nothing is said twice.
	if again, output := events(t, c, req); len(again) != len(all) || output != "before\nafter\n" {
		t.Errorf("%d events, then %d: %q", len(all), len(again), output)
	}
}

// If the supervisor dies as well, nobody can say how the program ended. The next worker ends what is left
// and invents nothing.
func TestCrash(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	a, w, req := crash(t, config, "exec sleep 600")
	child := *journaled(t, a, req).Child
	if err := syscall.Kill(child.Session, syscall.SIGKILL); err != nil { // The supervisor leads the session.
		t.Fatal(err)
	}
	b := adapter(t, config)
	if s, _ := b.Attempt(t.Context(), req.Run, req.Attempt); s.Phase != domain.PhaseIndeterminate {
		t.Errorf("%+v", s)
	}
	if s, err := b.StartRun(t.Context(), req); err != nil || s.Phase != domain.PhaseIndeterminate {
		t.Errorf("the same start again: %+v %v", s, err)
	}
	err := b.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
	if !domain.Is(err, domain.OutcomeUnknown) {
		t.Errorf("a stop of a program that nobody follows: %v", err)
	}
	awaits(t, "the program is gone", func() bool { return syscall.Kill(child.PID, 0) != nil })
	if files, err := b.Files(w.ID); err != nil {
		t.Errorf("the workspace is lost: %v", err)
	} else if _, err := files.Stat(t.Context(), "", false); err != nil {
		t.Error(err)
	}
	// What it can say is that nobody is left in the group. A child outside of it is seen by nobody.
	gone := []domain.CleanupItem{{Kind: "process_outside_group", Ref: ran(journaled(t, b, req)), Reason: "cannot_be_seen"}}
	if r, err := b.Cleanup(t.Context(), req.Run); err != nil || !slices.Equal(r.Retained, gone) || len(r.Removed) != 1 {
		t.Errorf("after the end of the program: %+v %v", r, err)
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); err != nil {
		t.Errorf("a resume after the end of the program: %v", err)
	}
}

// While something may still run that the worker cannot recognize with certainty, no other attempt starts
// beside it, however often somebody asks.
func TestCrashBesideUnknownSupervisor(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	a, _, req := crash(t, config, "exec sleep 600")
	// The journal without the folder of the attempt: nobody finds its supervisor any more.
	journal, err := os.ReadFile(filepath.Join(config.State, "journal.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	config.State = t.TempDir()
	if err := os.WriteFile(filepath.Join(config.State, "journal.jsonl"), journal, 0o600); err != nil {
		t.Fatal(err)
	}
	b := adapter(t, config)
	left := domain.CleanupItem{Kind: "process", Ref: ran(journaled(t, b, req)), Reason: "may_still_run"}
	for _, when := range []string{"before a cleanup", "after one", "after two"} {
		if s, err := b.ResumeRun(t.Context(), following(req)); !domain.Is(err, domain.OutcomeUnknown) {
			t.Errorf("a second program beside the first, %s: %+v %v", when, s, err)
		}
		if r, err := b.Cleanup(t.Context(), req.Run); err != nil || !slices.Equal(r.Retained, []domain.CleanupItem{left}) || len(r.Removed) != 0 {
			t.Errorf("the program that may still run is not reported, %s: %+v %v", when, r, err)
		}
	}
	// Another run of the same workspace, which a broker would send after a person has settled the first one.
	other := req
	other.Run, other.Attempt = domain.NewID(domain.Run), domain.NewID(domain.Attempt)
	if _, err := b.StartRun(t.Context(), other); !domain.Is(err, domain.WorkspaceNotReady) {
		t.Errorf("another run beside the program: %v", err)
	}
	start(t, b, workspace(t, b), nil, "true") // Another workspace has nothing to do with it.
	a.Close()
	if syscall.Kill(journaled(t, b, req).Child.PID, 0) == nil {
		t.Error("closing a worker leaves its program behind")
	}
	if _, err := b.StartRun(t.Context(), other); err != nil {
		t.Errorf("another run after its end: %v", err)
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); err != nil {
		t.Errorf("a resume after its end: %v", err)
	}
}

// crashed writes the journal of a worker of 4A that crashed while a process of this group ran, and returns
// its run.
func crashed(t *testing.T, config Config, group int) (run string) {
	t.Helper()
	log, err := attemptlog.Open(config.State)
	if err != nil {
		t.Fatal(err)
	}
	req := domain.StartRequest{Tenant: domain.NewID(domain.Tenant), Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1}
	_, _, begun := log.Begin(req, 1)
	_, recorded := log.Append(req.Attempt, domain.AttemptEvent{Kind: domain.ProcessStarted, Process: "prc", PID: int64(group), BootID: supervisor.BootID()})
	if err := errors.Join(begun, log.Intend(req.Attempt), recorded, log.Close()); err != nil {
		t.Fatal(err)
	}
	return req.Run
}

// A child that outlives the process that was started counts as well.
func TestCrashLeavesChild(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	first := osexec.Command("sh", "-c", "sleep 30 & sleep 0.1")
	first.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := first.Run(); err != nil {
		t.Fatal(err)
	}
	group := first.Process.Pid
	defer syscall.Kill(-group, syscall.SIGKILL)
	if syscall.Kill(group, 0) == nil {
		t.Fatal("the first process has not ended")
	}
	run, b := crashed(t, config, group), adapter(t, config)
	want := domain.CleanupItem{Kind: "process", Ref: "prc", Reason: "may_still_run"}
	if r, err := b.Cleanup(t.Context(), run); err != nil || !slices.Contains(r.Retained, want) {
		t.Errorf("%+v %v", r, err)
	}
	syscall.Kill(-group, syscall.SIGKILL)
	for end := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if r, err := b.Cleanup(t.Context(), run); err == nil && !slices.Contains(r.Retained, want) {
			break
		} else if time.Now().After(end) {
			t.Fatalf("after its end: %+v %v", r, err)
		}
	}
}

// The number of a program that has ended can belong to another one by now. The run stays blocked, and the
// other one stays alive.
func TestCrashAndNumberGivenAgain(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	other := osexec.Command("sleep", "30")
	other.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := other.Start(); err != nil {
		t.Fatal(err)
	}
	defer other.Wait()
	defer other.Process.Kill()
	before, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	w := workspace(t, before)
	before.Close()
	log, err := attemptlog.Open(config.State)
	if err != nil {
		t.Fatal(err)
	}
	req := domain.StartRequest{Tenant: domain.NewID(domain.Tenant), Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1}
	req.Spec.WorkspaceID = w.ID
	_, _, begun := log.Begin(req, 1)
	if err := os.MkdirAll(filepath.Join(config.State, "attempts", req.Attempt, "supervisor"), 0o700); err != nil {
		t.Fatal(err)
	}
	child := domain.Child{PID: other.Process.Pid, Start: "1", Session: 1, Boot: supervisor.BootID()}
	if err := errors.Join(begun, log.Intend(req.Attempt), log.Place(req.Attempt, child), log.Close()); err != nil {
		t.Fatal(err)
	}
	want := domain.CleanupItem{Kind: "process", Ref: req.Attempt, Reason: "may_still_run"}
	a := adapter(t, config)
	if r, err := a.Cleanup(t.Context(), req.Run); err != nil || !slices.Contains(r.Retained, want) {
		t.Errorf("%+v %v", r, err)
	}
	// It does not block other runs of the workspace, or a settlement could never free it.
	start(t, a, w, nil, "true")
	if err := other.Process.Signal(syscall.Signal(0)); err != nil {
		t.Errorf("the other program: %v", err)
	}
}

// A process that the worker may not signal is there all the same. Signal 0 only asks.
func TestCrashBesideForbiddenProcess(t *testing.T) {
	group := 2
	for ; !errors.Is(syscall.Kill(-group, 0), syscall.EPERM); group++ {
		if group == 1<<17 {
			t.Skip("there is no process group of another user")
		}
	}
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	run := crashed(t, config, group)
	want := domain.CleanupItem{Kind: "process", Ref: "prc", Reason: "may_still_run"}
	if r, err := adapter(t, config).Cleanup(t.Context(), run); err != nil || !slices.Contains(r.Retained, want) {
		t.Errorf("%+v %v", r, err)
	}
}

// A crash between the intent and the note of the process: the gate never opened, so nothing has run. That
// is certain, and another attempt may start.
func TestCrashWhileStarting(t *testing.T) {
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}}
	s := slow{make(chan struct{}), make(chan struct{})}
	first := config
	first.Executor = s
	a, err := New(first)
	if err != nil {
		t.Fatal(err)
	}
	w := workspace(t, a)
	req := start(t, a, w, nil, "touch", "ran")
	<-s.reached
	if err := a.log.Close(); err != nil {
		t.Fatal(err)
	}
	b := adapter(t, config)
	all, _ := events(t, b, req)
	if last := all[len(all)-1]; last.Kind != domain.NotStarted || last.ReasonCode != domain.BackendUnavailable || !last.Recovered {
		t.Errorf("%+v", last)
	}
	close(s.go_) // The first worker was only slow. It comes too late.
	a.Close()
	if _, err := os.Lstat(filepath.Join(w.LocalRoot, w.ID, "ran")); err == nil {
		t.Error("the program ran although it was reported as not started")
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); err != nil {
		t.Errorf("another attempt: %v", err)
	}
}

// The directory of a workspace is not another one that takes its place while it is being opened.
func TestWorkspaceSwappedWhileOpened(t *testing.T) {
	root, outside := directory(t), directory(t)
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{root}})
	w := workspace(t, a)
	path := filepath.Join(root, w.ID)
	a.openRoot = func(name string) (*os.Root, error) {
		if err := errors.Join(os.Rename(path, path+".old"), os.Symlink(outside, path)); err != nil {
			t.Error(err)
		}
		return os.OpenRoot(name)
	}
	if _, err := a.Files(w.ID); !domain.Is(err, domain.WorkspaceNotReady) {
		t.Errorf("another directory was opened: %v", err)
	}
	if err := errors.Join(os.Remove(path), os.Rename(path+".old", path)); err != nil {
		t.Fatal(err)
	}
	a.openRoot = os.OpenRoot
	if _, err := a.Files(w.ID); err != nil {
		t.Errorf("the right one again: %v", err)
	}
}

// The worker may be started without a root that it had before. What is there is then out of its reach.
func TestRootTakenAway(t *testing.T) {
	first, second := directory(t), directory(t)
	config := Config{Stage: "test", State: t.TempDir(), Roots: []string{first, second}}
	a, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	w := workspace(t, a) // In the first one.
	req := start(t, a, w, nil, "true")
	events(t, a, req)
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	precious := filepath.Join(first, w.ID, "precious")
	if err := os.WriteFile(precious, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	config.Roots = []string{second}
	b, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.Files(w.ID); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("files: %v", err)
	}
	if err := b.CreateWorkspace(t.Context(), w); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("making it again: %v", err)
	}
	again := req
	again.Run, again.Attempt = domain.NewID(domain.Run), domain.NewID(domain.Attempt)
	if _, err := b.StartRun(t.Context(), again); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("a run: %v", err)
	}
	r, err := b.DestroyWorkspace(t.Context(), w.ID)
	if want := (domain.CleanupItem{Kind: "file_tree", Ref: w.ID, Reason: "root_not_authorized"}); err != nil || len(r.Removed) != 0 || !slices.Contains(r.Retained, want) {
		t.Errorf("destroying it: %+v %v", r, err)
	}
	if _, err := os.Stat(precious); err != nil {
		t.Errorf("a file in a root that was taken away is gone: %v", err)
	}
	if err := b.Close(); err != nil {
		t.Fatal(err)
	}

	config.Roots = []string{first}
	if r, err := adapter(t, config).DestroyWorkspace(t.Context(), w.ID); err != nil || len(r.Removed) != 1 {
		t.Errorf("with the root again: %+v %v", r, err)
	}
}
