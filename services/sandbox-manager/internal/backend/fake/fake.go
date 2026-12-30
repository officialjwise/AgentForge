// Package fake is a backend that starts no process. The program that a run names decides what
// happens, so that tests of the broker can have every outcome when they need it.
package fake

import (
	"context"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/artifacts"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/attemptlog"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// The programs that a run can name, besides true, false, echo, env and sleep, which do what one
// expects of them.
const (
	// Stubborn ends only when it is killed.
	Stubborn = "fake-stubborn"
	// Chatty writes as many lines as its argument says.
	Chatty = "fake-chatty"
	// Forgets starts, and then the backend cannot say what became of it.
	Forgets = "fake-forgets"
	// Waits goes on until Finish is called or it is stopped, so a test decides when it ends and no
	// machine is too slow for it.
	Waits = "fake-waits"
	// Loud writes as many parts of the largest size as its argument says.
	Loud = "fake-loud"
	// Fails writes the ID of its attempt and ends with exit code 1.
	Fails = "fake-fails"
)

// Adapter is the scripted backend.
type Adapter struct {
	dir string
	log *attemptlog.Log

	mu     sync.Mutex
	report domain.CapabilityReport
	health domain.Health
	files  map[string]*workspacefs.FS
	live   map[string]*play
	ends   sync.WaitGroup
	closed chan struct{}
	starts map[string]int
	said   map[string][]byte // By tenant and digest. It is gone after a restart.
}

var _ backend.Adapter = (*Adapter)(nil)

// play is the script of one attempt while it is gone through.
type play struct {
	stop         chan domain.StopCause
	finish, over chan struct{}
}

// Report is what the fake says about itself unless SetReport changes it.
func Report(isolation domain.Isolation) domain.CapabilityReport {
	return domain.CapabilityReport{
		SchemaVersion: "1.0",
		Capabilities: []domain.Capability{
			{Key: "limit.wall_timeout_ms", Status: domain.Available, Enforcement: domain.Enforced},
			{Key: "limit.pids", Status: domain.Available, Enforcement: domain.Advisory},
			{Key: "limit.memory_bytes", Status: domain.Unsupported, Enforcement: domain.NotEnforced},
		},
		Isolation:          domain.Verified[domain.Isolation]{Value: isolation, Status: domain.Available},
		Tenancy:            domain.Verified[domain.Tenancy]{Value: domain.SharedHost, Status: domain.Available},
		Architecture:       domain.Verified[string]{Value: "fake", Status: domain.Available},
		OS:                 "fake",
		MaxConcurrentRuns:  100,
		Profiles:           []domain.ProfileRef{},
		GuaranteeStatement: "Scripted backend for tests. It runs nothing, and what it says about isolation means nothing.",
	}
}

// New keeps its journal and its workspaces in dir.
func New(dir string, report domain.CapabilityReport) (*Adapter, error) {
	log, err := attemptlog.OpenUnsafe(dir)
	if err != nil {
		return nil, err
	}
	return &Adapter{
		dir: dir, log: log, report: report, health: domain.Health{State: domain.Healthy, ReasonCodes: []string{}},
		files: map[string]*workspacefs.FS{}, live: map[string]*play{}, starts: map[string]int{}, said: map[string][]byte{},
		closed: make(chan struct{}),
	}, nil
}

// Close is a crash: what runs is not finished and nothing more is recorded.
func (a *Adapter) Close() error {
	close(a.closed)
	a.ends.Wait()
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, f := range a.files {
		f.Close()
	}
	return a.log.Close()
}

// SetReport and SetHealth change what the backend says from now on.
func (a *Adapter) SetReport(r domain.CapabilityReport) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.report = r
}

func (a *Adapter) SetHealth(h domain.Health) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.health = h
}

// Starts says how often a process of this attempt was started. More than once is always wrong.
func (a *Adapter) Starts() map[string]int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return maps.Clone(a.starts)
}

// Finish ends the program Waits of an attempt that was started. It returns when the end is recorded.
func (a *Adapter) Finish(attempt string) {
	a.mu.Lock()
	p := a.live[attempt]
	a.mu.Unlock()
	close(p.finish)
	<-p.over
}

func (a *Adapter) Register(ctx context.Context) (domain.Registration, error) {
	report, err := a.Capabilities(ctx)
	return domain.Registration{Build: "fake", JournalID: a.log.ID(), Capabilities: report, BootID: "fake"}, err
}

func (a *Adapter) Capabilities(context.Context) (domain.CapabilityReport, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.report, nil
}

func (a *Adapter) Health(context.Context) (domain.Health, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	h := a.health
	h.LastHeartbeat = time.Now().UTC()
	return h, nil
}

func (a *Adapter) CreateWorkspace(_ context.Context, spec domain.WorkspaceSpec) error {
	if _, err := domain.ParseID(domain.Workspace, spec.ID); err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if spec.Trust != domain.Trusted && !a.report.Isolation.Value.AtLeast(domain.Container) {
		return domain.Errorf(domain.IsolationRequired, "this backend has no isolation")
	}
	if known, ok := a.log.Workspace(spec.ID); ok {
		if known != spec {
			return domain.Errorf(domain.Conflict, "this workspace is known with other properties")
		}
		return nil
	}
	if err := os.MkdirAll(filepath.Join(a.dir, "workspaces", spec.ID), 0o700); err != nil {
		return err
	}
	return a.log.AddWorkspace(spec)
}

func (a *Adapter) DestroyWorkspace(_ context.Context, id string) (domain.CleanupReport, error) {
	report := domain.NewCleanupReport("workspace", id)
	a.mu.Lock()
	defer a.mu.Unlock()
	spec, ok := a.log.Workspace(id)
	if !ok {
		return report, nil
	}
	if len(a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Workspace == id && at.Active() })) > 0 {
		return report, domain.Errorf(domain.Conflict, "an attempt still uses the workspace")
	}
	if f := a.files[id]; f != nil {
		f.Close()
		delete(a.files, id)
	}
	if err := os.RemoveAll(filepath.Join(a.dir, "workspaces", id)); err != nil {
		return report, err
	}
	report.Removed = append(report.Removed, domain.CleanupItem{Kind: "file_tree", Ref: id})
	return report, a.log.DropWorkspace(spec)
}

func (a *Adapter) Files(workspace string) (backend.Files, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, ok := a.log.Workspace(workspace); !ok {
		return nil, domain.Errorf(domain.WorkspaceNotReady, "this backend does not have the workspace")
	}
	if a.files[workspace] == nil {
		root, err := os.OpenRoot(filepath.Join(a.dir, "workspaces", workspace))
		if err != nil {
			return nil, err
		}
		a.files[workspace] = workspacefs.New(root, 0)
	}
	return backend.DirectFiles{FS: a.files[workspace]}, nil
}

func (a *Adapter) StartRun(_ context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	var none domain.AttemptStatus
	spec, err := req.Spec.Normalize()
	if err != nil {
		return none, err
	}
	if hash, err := spec.Hash(); err != nil || hash != req.SpecHash {
		return none, domain.Errorf(domain.Invalid, "the run spec does not match its hash")
	}
	if err := errors.Join(spec.Command.CheckInput(req.Input), spec.Command.Startable()); err != nil {
		return none, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := a.report.Satisfies(spec); err != nil {
		return none, err
	}
	if w, ok := a.log.Workspace(spec.WorkspaceID); !ok || w.Tenant != req.Tenant {
		return none, domain.Errorf(domain.WorkspaceNotReady, "this backend does not have the workspace")
	}
	status, fresh, err := a.log.Begin(req, a.report.MaxConcurrentRuns)
	if err != nil || !fresh {
		return status, err
	}
	p := &play{stop: make(chan domain.StopCause, 2), finish: make(chan struct{}), over: make(chan struct{})}
	a.live[req.Attempt] = p
	a.ends.Go(func() {
		defer close(p.over)
		a.play(req, spec, p)
	})
	return status, nil
}

func (a *Adapter) ResumeRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	if req.Previous == "" || req.Previous == req.Attempt {
		return domain.AttemptStatus{}, domain.Errorf(domain.Invalid, "a resume names the attempt that it follows")
	}
	return a.StartRun(ctx, req)
}

// play goes through the script of a program.
func (a *Adapter) play(req domain.StartRequest, spec domain.RunSpec, p *play) {
	add := func(e domain.AttemptEvent) { a.log.Append(req.Attempt, e) }
	add(domain.AttemptEvent{Kind: domain.Prepared})
	argv := spec.Command.Argv
	if spec.Command.Mode == domain.ByShell {
		argv = []string{"echo", spec.Command.Shell, spec.Command.Script} // It only says what it was given.
	}
	known := []string{"true", "false", "echo", "env", "sleep", "cat", Stubborn, Chatty, Loud, Fails, Forgets, Waits}
	if !slices.Contains(known, argv[0]) {
		add(domain.AttemptEvent{Kind: domain.NotStarted, ReasonCode: domain.NotFound})
		return
	}
	select {
	case <-p.stop:
		add(domain.AttemptEvent{Kind: domain.NotStarted, Cancelled: true})
		return
	default:
	}
	if a.log.Intend(req.Attempt) != nil {
		return
	}
	a.mu.Lock()
	a.starts[req.Attempt]++
	a.mu.Unlock()
	began := time.Now()
	process := domain.NewID(domain.Process)
	add(domain.AttemptEvent{Kind: domain.ProcessStarted, Process: process, PID: 1})
	exit := domain.Exit{Cause: domain.BySelf}
	var offset uint64
	say := func(text string) {
		a.mu.Lock()
		a.said[req.Tenant+workspacefs.Digest([]byte(text))] = []byte(text)
		a.mu.Unlock()
		add(domain.AttemptEvent{
			Kind: domain.OutputRecorded, Process: process, Stream: "stdout", Offset: offset, Length: uint64(len(text)),
			Artifact: &domain.ArtifactRef{
				ID: domain.NewID(domain.Artifact), SHA256: workspacefs.Digest([]byte(text)), Size: uint64(len(text)), MediaType: "application/octet-stream",
			},
		})
		offset += uint64(len(text))
	}
	var timeout <-chan time.Time
	if t := spec.Limits.WallTimeoutMS; t != nil {
		timeout = time.After(time.Duration(t.Value) * time.Millisecond)
	}
	switch argv[0] {
	case "false":
		exit.Code = 1
	case Fails:
		say(req.Attempt + "\n")
		exit.Code = 1
	case "cat":
		say(string(req.Input))
	case "echo":
		say(strings.Join(argv[1:], " ") + "\n")
	case "env":
		text := ""
		for _, name := range slices.Sorted(maps.Keys(spec.Command.Environment)) {
			text += name + "=" + spec.Command.Environment[name] + "\n"
		}
		say(text)
	case Chatty:
		count, _ := strconv.Atoi(argv[1])
		for range count {
			say("line\n")
		}
	case Loud:
		count, _ := strconv.Atoi(argv[1])
		for i := range count {
			say(strings.Repeat(string(rune('a'+i%26)), backend.MaxPart))
		}
	case Forgets:
		<-a.closed
		return
	case "sleep", Stubborn, Waits:
		var ends <-chan time.Time
		var finish <-chan struct{}
		if argv[0] == Waits {
			finish = p.finish
		}
		if argv[0] == "sleep" && len(argv) == 2 {
			d, _ := time.ParseDuration(argv[1] + "s")
			ends = time.After(d)
		}
		for waiting := true; waiting; {
			select {
			case <-ends:
				waiting = false
			case <-finish:
				waiting = false
			case <-timeout:
				add(domain.AttemptEvent{Kind: domain.Stopping, Cause: domain.ByTimeout})
				exit = domain.Exit{Code: -1, Signal: "SIGTERM", Cause: domain.ByTimeout}
				waiting = false
			case cause := <-p.stop:
				if argv[0] == Stubborn && cause == domain.ByCancel {
					continue
				}
				exit = domain.Exit{Code: -1, Signal: "SIGTERM", Cause: cause}
				waiting = false
			case <-a.closed:
				return
			}
		}
	}
	exit.DurationMS = time.Since(began).Milliseconds()
	add(domain.AttemptEvent{Kind: domain.ProcessExited, Process: process, Exit: &exit})
}

func (a *Adapter) CancelRun(_ context.Context, req domain.CancelRequest) error {
	if err := a.log.Check(req.Run, req.Attempt, req.Token); err != nil {
		return err
	}
	cause := domain.ByCancel
	switch req.Mode {
	case domain.Graceful:
	case domain.Terminate:
		cause = domain.ByKill
	default:
		return domain.Errorf(domain.Invalid, "unknown way to cancel")
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if p := a.live[req.Attempt]; p != nil {
		select {
		case p.stop <- cause:
		default:
		}
	}
	return nil
}

func (a *Adapter) Attempt(_ context.Context, run, attempt string) (domain.AttemptStatus, error) {
	return a.log.Status(run, attempt), nil
}

func (a *Adapter) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	return a.log.Events(ctx, run, attempt, from)
}

func (a *Adapter) Artifacts(_ context.Context, run string) ([]domain.ArtifactRef, error) {
	refs := []domain.ArtifactRef{}
	for _, at := range a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Run == run }) {
		for _, e := range at.Events {
			if e.Artifact != nil {
				refs = append(refs, *e.Artifact)
			}
		}
	}
	return refs, nil
}

func (a *Adapter) Artifact(_ context.Context, tenant, sha256 string) ([]byte, error) {
	if err := artifacts.Check(tenant, sha256); err != nil {
		return nil, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	content, ok := a.said[tenant+sha256]
	if !ok {
		return nil, domain.Errorf(domain.NotFound, "there is no such artifact")
	}
	return slices.Clone(content), nil
}

func (a *Adapter) Cleanup(_ context.Context, run string) (domain.CleanupReport, error) {
	report := domain.NewCleanupReport("run", run)
	attempts := a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Run == run })
	for _, at := range attempts {
		if at.Active() {
			return report, domain.Errorf(domain.Conflict, "an attempt of the run has not ended")
		}
		report.Removed = append(report.Removed, domain.CleanupItem{Kind: "attempt_files", Ref: at.ID})
	}
	if len(attempts) == 0 {
		return report, nil
	}
	return report, a.log.Forget(run)
}
