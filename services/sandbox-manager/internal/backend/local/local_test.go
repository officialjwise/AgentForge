package local

import (
	"errors"
	"os"
	osexec "os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/attemptlog"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
)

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

func events(t *testing.T, a *Adapter, req domain.StartRequest) (all []domain.AttemptEvent, output string) {
	t.Helper()
	stream, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	for e := range stream {
		all = append(all, e)
		if e.Kind == domain.OutputRecorded && e.Artifact != nil {
			content, err := a.artifacts.Get(req.Tenant, e.Artifact.SHA256)
			if err != nil {
				t.Fatal(err)
			}
			output += string(content)
		}
	}
	return all, output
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
		if _, err := New(Config{State: t.TempDir(), Roots: []string{bad}}); !domain.Is(err, domain.LocalRootNotAuthorized) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	if _, err := New(Config{State: t.TempDir()}); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("no root: %v", err)
	}
	if _, err := New(Config{State: inner, Roots: []string{root}}); !domain.Is(err, domain.LocalRootNotAuthorized) {
		t.Errorf("state in a root: %v", err)
	}
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{inner}})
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
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{root}})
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
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}})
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

func TestPrograms(t *testing.T) {
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}})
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

func TestOutputLimitAndArtifacts(t *testing.T) {
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	req := start(t, a, w, func(s *domain.RunSpec) { s.Limits.OutputBytes = &domain.Limit{Value: 100000, Required: true} },
		"sh", "-c", "head -c 150000 /dev/zero")
	all, output := events(t, a, req)
	exit := all[len(all)-1].Exit
	whole := all[len(all)-2]
	if len(output) != 100000 || !exit.OutputTruncated || whole.Kind != domain.ArtifactCreated || whole.Artifact.Size != 100000 {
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
	return exec.Basic{}.Start(spec, o)
}

// A cancel either comes before the process or finds it. It is never lost in between.
func TestCancelWhileStarting(t *testing.T) {
	s := slow{make(chan struct{}), make(chan struct{})}
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}, Executor: s})
	req := start(t, a, workspace(t, a), nil, "sleep", "20")
	<-s.reached
	cancelled := make(chan error)
	go func() {
		cancelled <- a.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
	}()
	time.Sleep(50 * time.Millisecond)
	close(s.go_)
	if err := <-cancelled; err != nil {
		t.Fatal(err)
	}
	all, _ := events(t, a, req)
	if last := all[len(all)-1]; last.Exit == nil || last.Exit.Result() != domain.Killed {
		t.Errorf("%+v", last)
	}
}

// Removing a large tree takes long. A stop of another run does not wait for it.
func TestStopDuringRemoval(t *testing.T) {
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}})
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
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{directory(t)}})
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

// After a crash of the worker nobody can say how a process ended, and nothing starts it again. While it
// may run, no other attempt of the run starts beside it.
func TestCrash(t *testing.T) {
	config := Config{State: t.TempDir(), Roots: []string{directory(t)}}
	a, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	w := workspace(t, a)
	req := start(t, a, w, nil, "sleep", "30")
	stream, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	<-stream
	started := <-stream
	if err := a.log.Close(); err != nil { // Nothing more reaches the journal, as after a crash.
		t.Fatal(err)
	}

	b := adapter(t, config)
	if s, _ := b.Attempt(t.Context(), req.Run, req.Attempt); s.Phase != domain.PhaseIndeterminate || s.LastSource != 2 {
		t.Errorf("%+v", s)
	}
	if s, err := b.StartRun(t.Context(), req); err != nil || s.Phase != domain.PhaseIndeterminate {
		t.Errorf("the same start again: %+v %v", s, err)
	}
	err = b.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
	if !domain.Is(err, domain.OutcomeUnknown) {
		t.Errorf("a stop of a process that the worker lost: %v", err)
	}
	next := following(req)
	for _, when := range []string{"before a cleanup", "after one", "after two"} {
		if s, err := b.ResumeRun(t.Context(), next); !domain.Is(err, domain.OutcomeUnknown) {
			t.Errorf("a second process beside the first, %s: %+v %v", when, s, err)
		}
		r, err := b.Cleanup(t.Context(), req.Run)
		if err != nil || len(r.Retained) != 1 || r.Retained[0].Reason != "may_still_run" || r.Retained[0].Ref != started.Process || len(r.Removed) != 0 {
			t.Errorf("the process that may still run is not reported, %s: %+v %v", when, r, err)
		}
	}
	if files, err := b.Files(w.ID); err != nil {
		t.Errorf("the workspace is lost: %v", err)
	} else if _, err := files.Stat(t.Context(), "", false); err != nil {
		t.Error(err)
	}
	a.Close()
	if syscall.Kill(int(started.PID), 0) == nil {
		t.Error("closing a worker leaves its process behind")
	}
	// What it can say is that nobody is left in the group. A child outside of it is seen by nobody.
	gone := []domain.CleanupItem{{Kind: "process_outside_group", Ref: started.Process, Reason: "cannot_be_seen"}}
	if r, err := b.Cleanup(t.Context(), req.Run); err != nil || !slices.Equal(r.Retained, gone) || len(r.Removed) != 1 {
		t.Errorf("after the end of the process: %+v %v", r, err)
	}
	if _, err := b.ResumeRun(t.Context(), next); err != nil {
		t.Errorf("a resume after the end of the process: %v", err)
	}
}

// crashed writes the journal of a worker that crashed while a process of this group ran, and returns its run.
func crashed(t *testing.T, config Config, group int) (run string) {
	t.Helper()
	log, err := attemptlog.Open(config.State)
	if err != nil {
		t.Fatal(err)
	}
	req := domain.StartRequest{Tenant: domain.NewID(domain.Tenant), Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1}
	_, _, begun := log.Begin(req, 1)
	_, recorded := log.Append(req.Attempt, domain.AttemptEvent{Kind: domain.ProcessStarted, Process: "prc", PID: int64(group), BootID: bootID()})
	if err := errors.Join(begun, log.Intend(req.Attempt), recorded, log.Close()); err != nil {
		t.Fatal(err)
	}
	return req.Run
}

// A child that outlives the process that was started counts as well.
func TestCrashLeavesChild(t *testing.T) {
	config := Config{State: t.TempDir(), Roots: []string{directory(t)}}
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

// A process that the worker may not signal is there all the same. Signal 0 only asks.
func TestCrashBesideForbiddenProcess(t *testing.T) {
	group := 2
	for ; !errors.Is(syscall.Kill(-group, 0), syscall.EPERM); group++ {
		if group == 1<<17 {
			t.Skip("there is no process group of another user")
		}
	}
	config := Config{State: t.TempDir(), Roots: []string{directory(t)}}
	run := crashed(t, config, group)
	want := domain.CleanupItem{Kind: "process", Ref: "prc", Reason: "may_still_run"}
	if r, err := adapter(t, config).Cleanup(t.Context(), run); err != nil || !slices.Contains(r.Retained, want) {
		t.Errorf("%+v %v", r, err)
	}
}

// A crash between the intent and the start leaves no number to look for. The report says so all the same.
func TestCrashWhileStarting(t *testing.T) {
	config := Config{State: t.TempDir(), Roots: []string{directory(t)}}
	s := slow{make(chan struct{}), make(chan struct{})}
	first := config
	first.Executor = s
	a, err := New(first)
	if err != nil {
		t.Fatal(err)
	}
	req := start(t, a, workspace(t, a), nil, "sleep", "30")
	<-s.reached
	if err := a.log.Close(); err != nil {
		t.Fatal(err)
	}
	b := adapter(t, config)
	r, err := b.Cleanup(t.Context(), req.Run)
	if want := (domain.CleanupItem{Kind: "process", Ref: req.Attempt, Reason: "may_still_run"}); err != nil || len(r.Retained) != 1 || r.Retained[0] != want {
		t.Errorf("%+v %v", r, err)
	}
	if _, err := b.ResumeRun(t.Context(), following(req)); !domain.Is(err, domain.OutcomeUnknown) {
		t.Errorf("a resume beside a process that nobody can look for: %v", err)
	}
	close(s.go_)
	a.Close()
}

// Without the root of its workspace the worker still looks for a process that it left there, and says that
// it cannot stop it.
func TestProcessInRootTakenAway(t *testing.T) {
	first, second := directory(t), directory(t)
	config := Config{State: t.TempDir(), Roots: []string{first}}
	a, err := New(config)
	if err != nil {
		t.Fatal(err)
	}
	req := start(t, a, workspace(t, a), nil, "sleep", "30")
	stream, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	<-stream
	started := <-stream
	if err := a.log.Close(); err != nil { // As after a crash.
		t.Fatal(err)
	}
	config.Roots = []string{second}
	b := adapter(t, config)
	err = b.CancelRun(t.Context(), domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
	if !domain.Is(err, domain.OutcomeUnknown) {
		t.Errorf("a stop: %v", err)
	}
	left := domain.CleanupItem{Kind: "process", Ref: started.Process, Reason: "may_still_run"}
	if r, err := b.Cleanup(t.Context(), req.Run); err != nil || !slices.Contains(r.Retained, left) {
		t.Errorf("while it runs: %+v %v", r, err)
	}
	a.Close()
	if r, err := b.Cleanup(t.Context(), req.Run); err != nil || slices.Contains(r.Retained, left) {
		t.Errorf("after its end: %+v %v", r, err)
	}
}

// The directory of a workspace is not another one that takes its place while it is being opened.
func TestWorkspaceSwappedWhileOpened(t *testing.T) {
	root, outside := directory(t), directory(t)
	a := adapter(t, Config{State: t.TempDir(), Roots: []string{root}})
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
	config := Config{State: t.TempDir(), Roots: []string{first, second}}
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
