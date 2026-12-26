// Package local is trusted local execution: processes of the worker's own user, on this machine,
// without any isolation (4A-F07, 4A-F16). It is opt-in, runs trusted code only and says so.
package local

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	osexec "os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/artifacts"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/attemptlog"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/exec"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// Guarantee is what every capability report of this backend says.
const Guarantee = "Trusted local execution, no isolation. Processes have every right of the user that runs the worker."

const (
	defaultTimeout = time.Hour
	defaultOutput  = 10 << 20
	maxOutput      = 64 << 20
)

// Config starts a local backend.
type Config struct {
	// State is a folder of its own, for the journal, the artifacts and the homes of processes.
	State string
	// Roots are the directories in which workspaces may be made. There is no default.
	Roots []string
	// Path lists the directories in which programs are looked up.
	Path     []string
	MaxRuns  int
	Build    string
	Grace    time.Duration
	Executor exec.Executor
}

// Adapter is the local backend.
type Adapter struct {
	config    Config
	log       *attemptlog.Log
	artifacts *artifacts.Store
	running   sync.WaitGroup

	// changing is held while workspaces and attempts come and go, and guards files. Removing a large
	// tree takes long, so a stop never waits for it. Whoever needs both takes it before mu.
	changing sync.Mutex
	files    map[string]*workspacefs.FS
	openRoot func(string) (*os.Root, error) // os.OpenRoot, unless a test comes in between.

	mu   sync.Mutex
	live map[string]*attempt
}

// attempt is one that this process of the worker started. mu guards it.
type attempt struct {
	process   exec.Process
	cancelled bool
}

var _ backend.Adapter = (*Adapter)(nil)

// New opens the state folder. It must not lie in a workspace root, or a run could be given it.
func New(config Config) (*Adapter, error) {
	if len(config.Roots) == 0 {
		return nil, domain.Errorf(domain.LocalRootNotAuthorized, "name at least one workspace root; there is no default")
	}
	if err := os.MkdirAll(config.State, 0o700); err != nil {
		return nil, err
	}
	state, err := filepath.EvalSymlinks(config.State)
	if err != nil {
		return nil, err
	}
	if config.State, err = filepath.Abs(state); err != nil {
		return nil, err
	}
	for _, root := range config.Roots {
		if err := CheckRoot(root); err != nil {
			return nil, err
		}
		if within(root, config.State) || within(config.State, root) {
			return nil, domain.Errorf(domain.LocalRootNotAuthorized, "the state folder and a workspace root contain each other")
		}
	}
	if len(config.Path) == 0 {
		config.Path = []string{"/usr/bin", "/bin", "/usr/sbin", "/sbin"}
	}
	for _, dir := range config.Path {
		if !filepath.IsAbs(dir) || strings.Contains(dir, ":") {
			return nil, domain.Errorf(domain.Invalid, "every directory for programs is an absolute path")
		}
	}
	if config.MaxRuns <= 0 {
		config.MaxRuns = 4
	}
	if config.Grace <= 0 {
		config.Grace = exec.DefaultGrace
	}
	if config.Executor == nil {
		config.Executor = exec.Basic{}
	}
	log, err := attemptlog.Open(config.State)
	if err != nil {
		return nil, err
	}
	store, err := artifacts.Open(filepath.Join(config.State, "artifacts"))
	if err != nil {
		return nil, errors.Join(err, log.Close())
	}
	return &Adapter{
		config: config, log: log, artifacts: store, files: map[string]*workspacefs.FS{}, live: map[string]*attempt{},
		openRoot: os.OpenRoot,
	}, nil
}

// Close kills what still runs, waits for it and closes the state folder.
func (a *Adapter) Close() error {
	a.mu.Lock()
	for _, at := range a.live {
		at.cancelled = true
		if at.process != nil {
			at.process.Stop(domain.Terminate)
		}
	}
	a.mu.Unlock()
	a.running.Wait()
	a.changing.Lock()
	defer a.changing.Unlock()
	for id, f := range a.files {
		f.Close()
		delete(a.files, id)
	}
	return errors.Join(a.artifacts.Close(), a.log.Close())
}

func (a *Adapter) Register(ctx context.Context) (domain.Registration, error) {
	report, err := a.Capabilities(ctx)
	return domain.Registration{Build: a.config.Build, JournalID: a.log.ID(), Capabilities: report}, err
}

func (a *Adapter) Capabilities(context.Context) (domain.CapabilityReport, error) {
	now := time.Now().UTC().Truncate(time.Millisecond)
	unsupported := func(key string) domain.Capability {
		return domain.Capability{
			Key: key, Status: domain.Unsupported, Enforcement: domain.NotEnforced, Note: "This backend sets no such limit.",
		}
	}
	const own = "services/sandbox-manager/internal/exec/exec_test.go"
	return domain.CapabilityReport{
		SchemaVersion: "1.0",
		Capabilities: []domain.Capability{
			unsupported("limit.cpu_millis"), unsupported("limit.memory_bytes"), unsupported("limit.pids"),
			unsupported("limit.disk_bytes"), unsupported("limit.open_files"),
			{Key: "limit.output_bytes", Status: domain.Available, Enforcement: domain.Enforced, EvidenceRef: own,
				Note: "Output above the limit is dropped and reported as truncated."},
			{Key: "limit.wall_timeout_ms", Status: domain.Available, Enforcement: domain.Enforced, EvidenceRef: own,
				Note: "Applies to the process and its process group. A descendant that leaves the group is not stopped."},
			{Key: "network.egress_deny", Status: domain.Unsupported, Enforcement: domain.NotEnforced, Note: "The network is open."},
			{Key: "fs.confined", Status: domain.Unsupported, Enforcement: domain.NotEnforced,
				Note: "The file API stays in the workspace. A process does not have to."},
			{Key: "sensor.coverage", Status: domain.NotVerified, Enforcement: domain.NotEnforced, Note: "No sensor observes this backend."},
		},
		Isolation:          domain.Verified[domain.Isolation]{Value: domain.TrustedLocalNone, Status: domain.Available, VerifiedAt: &now},
		Tenancy:            domain.Verified[domain.Tenancy]{Value: domain.SingleTenantHost, Status: domain.NotVerified},
		Architecture:       domain.Verified[string]{Value: runtime.GOARCH, Status: domain.Available, VerifiedAt: &now},
		OS:                 runtime.GOOS,
		Kernel:             kernel(),
		MaxConcurrentRuns:  a.config.MaxRuns,
		Profiles:           []domain.ProfileRef{},
		GuaranteeStatement: Guarantee,
	}, nil
}

func (a *Adapter) Health(context.Context) (domain.Health, error) {
	h := domain.Health{State: domain.Healthy, ReasonCodes: []string{}, LastHeartbeat: time.Now().UTC()}
	if a.log.Err() != nil {
		h.State, h.ReasonCodes = domain.Unavailable, []string{"worker.journal_failed"}
	}
	return h, nil
}

// ---- Workspaces ----------------------------------------------------------------------------------

func (a *Adapter) CreateWorkspace(_ context.Context, spec domain.WorkspaceSpec) error {
	if _, err := domain.ParseID(domain.Workspace, spec.ID); err != nil {
		return err
	}
	if _, err := domain.ParseID(domain.Tenant, spec.Tenant); err != nil {
		return err
	}
	if spec.Trust != domain.Trusted {
		return domain.Errorf(domain.IsolationRequired, "local execution has no isolation, so it takes trusted work only")
	}
	if !a.mayUse(spec) {
		return domain.Errorf(domain.LocalRootNotAuthorized, "this worker was not started with this workspace root")
	}
	if err := CheckRoot(spec.LocalRoot); err != nil {
		return err
	}
	a.changing.Lock()
	defer a.changing.Unlock()
	known, ours := a.log.Workspace(spec.ID)
	if ours && known != spec {
		return domain.Errorf(domain.Conflict, "this workspace is known with another root, tenant or trust")
	}
	path := filepath.Join(spec.LocalRoot, spec.ID)
	if !ours {
		// What is there already was not made by this worker, and destroying it later would be wrong.
		if _, err := os.Lstat(path); err == nil {
			return domain.Errorf(domain.PathConflict, "something with the name of the workspace exists in the root")
		}
		if err := a.log.AddWorkspace(spec); err != nil {
			return err
		}
	}
	if err := os.Mkdir(path, 0o700); err != nil && !(ours && errors.Is(err, fs.ErrExist)) {
		return domain.Errorf(domain.Internal, "the workspace cannot be made").Because(err)
	}
	return nil
}

func (a *Adapter) DestroyWorkspace(_ context.Context, id string) (domain.CleanupReport, error) {
	report := domain.NewCleanupReport("workspace", id)
	a.changing.Lock()
	defer a.changing.Unlock()
	spec, ours := a.log.Workspace(id)
	if !ours {
		return report, nil
	}
	if !a.mayUse(spec) {
		report.Retained = append(report.Retained, domain.CleanupItem{Kind: "file_tree", Ref: id, Reason: "root_not_authorized"})
		return report, nil
	}
	busy := a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Workspace == id && at.Active() })
	if len(busy) > 0 {
		return report, domain.Errorf(domain.Conflict, "an attempt still uses the workspace")
	}
	if f := a.files[id]; f != nil {
		f.Close()
		delete(a.files, id)
	}
	root, err := os.OpenRoot(spec.LocalRoot)
	if err == nil {
		defer root.Close()
		err = root.RemoveAll(id) // It does not follow links.
	}
	if err != nil {
		report.Failed = append(report.Failed, domain.CleanupItem{Kind: "file_tree", Ref: id, Reason: "file_system_error"})
		return report, nil
	}
	report.Removed = append(report.Removed, domain.CleanupItem{Kind: "file_tree", Ref: id})
	return report, a.log.DropWorkspace(spec)
}

func (a *Adapter) Files(workspace string) (backend.Files, error) {
	f, _, err := a.open(workspace)
	if err != nil {
		return nil, err
	}
	return backend.DirectFiles{FS: f}, nil
}

// mayUse says whether this worker was started with the root of a workspace. An earlier life of it may
// have had others, and made workspaces there.
func (a *Adapter) mayUse(spec domain.WorkspaceSpec) bool {
	return slices.Contains(a.config.Roots, spec.LocalRoot)
}

// open returns the one FS of a workspace, and its directory.
func (a *Adapter) open(workspace string) (*workspacefs.FS, string, error) {
	a.changing.Lock()
	defer a.changing.Unlock()
	spec, ours := a.log.Workspace(workspace)
	if ours && !a.mayUse(spec) {
		return nil, "", domain.Errorf(domain.LocalRootNotAuthorized, "this worker was not started with the root of this workspace")
	}
	path := filepath.Join(spec.LocalRoot, workspace)
	if ours && a.files[workspace] != nil {
		return a.files[workspace], path, nil
	}
	notReady := domain.Errorf(domain.WorkspaceNotReady, "this backend does not have the workspace")
	if !ours {
		return nil, "", notReady
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() {
		return nil, "", notReady.Because(err)
	}
	root, err := a.openRoot(path)
	if err != nil {
		return nil, "", notReady.Because(err)
	}
	// What was opened is what was looked at, and not something that took its place.
	if opened, err := root.Stat("."); err != nil || !os.SameFile(info, opened) {
		root.Close()
		return nil, "", notReady.Because(err)
	}
	f := workspacefs.New(root, 0)
	a.files[workspace] = f
	return f, path, nil
}

// ---- Attempts ------------------------------------------------------------------------------------

func (a *Adapter) StartRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	var none domain.AttemptStatus
	spec, err := req.Spec.Normalize()
	if err != nil {
		return none, err
	}
	if hash, err := spec.Hash(); err != nil || hash != req.SpecHash {
		return none, domain.Errorf(domain.Invalid, "the run spec does not match its hash")
	}
	report, _ := a.Capabilities(ctx)
	if err := report.Satisfies(spec); err != nil {
		return none, err
	}
	if o := spec.Limits.OutputBytes; o != nil && o.Value > maxOutput {
		return none, domain.Errorf(domain.CapabilityUnsatisfied, "this backend keeps at most %d bytes of output", maxOutput)
	}
	files, dir, err := a.open(spec.WorkspaceID)
	if err != nil {
		return none, err
	}
	if known, _ := a.log.Workspace(spec.WorkspaceID); known.Tenant != req.Tenant {
		return none, domain.Errorf(domain.WorkspaceNotReady, "this backend does not have the workspace")
	}

	a.changing.Lock()
	defer a.changing.Unlock()
	for _, at := range a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Run == req.Run && at.ID != req.Attempt }) {
		if _, there := leftover(at); there {
			return none, domain.Errorf(domain.OutcomeUnknown, "a process of an earlier attempt may still run")
		}
	}
	a.mu.Lock() // A stop that finds the attempt has to find it among the live ones too.
	defer a.mu.Unlock()
	status, fresh, err := a.log.Begin(req, a.config.MaxRuns)
	if err != nil || !fresh {
		return status, err
	}
	at := &attempt{}
	a.live[req.Attempt] = at
	a.running.Go(func() {
		a.run(at, req, spec, files, dir)
		a.mu.Lock()
		delete(a.live, req.Attempt)
		a.mu.Unlock()
	})
	return status, nil
}

func (a *Adapter) ResumeRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	// StartRun refuses while any attempt of the run may have a process. An attempt that this journal
	// does not know has been cleaned up, or ran elsewhere: the broker has reconciled it before.
	if req.Previous == "" || req.Previous == req.Attempt {
		return domain.AttemptStatus{}, domain.Errorf(domain.Invalid, "a resume names the attempt that it follows")
	}
	return a.StartRun(ctx, req)
}

// program finds argv[0]: a plain name in the configured directories, a relative path in the
// workspace, and an absolute path only if it lies in one of the directories.
func (a *Adapter) program(name string, files *workspacefs.FS, dir string) (string, error) {
	missing := domain.Errorf(domain.NotFound, "the program was not found where programs may come from")
	var candidates []string
	switch {
	case filepath.IsAbs(name):
		if filepath.Clean(name) != name || !slices.Contains(a.config.Path, filepath.Dir(name)) {
			return "", missing
		}
		candidates = []string{name}
	case strings.Contains(name, "/"):
		name = strings.TrimPrefix(name, "./")
		if _, _, _, err := files.Read(name, 1); err != nil {
			return "", err
		}
		candidates = []string{filepath.Join(dir, name)}
	default:
		for _, p := range a.config.Path {
			candidates = append(candidates, filepath.Join(p, name))
		}
	}
	for _, c := range candidates {
		if found, err := osexec.LookPath(c); err == nil {
			return found, nil
		}
	}
	return "", missing
}

// run takes an attempt from its acceptance to its last event.
func (a *Adapter) run(at *attempt, req domain.StartRequest, spec domain.RunSpec, files *workspacefs.FS, dir string) {
	id := req.Attempt
	add := func(e domain.AttemptEvent) bool {
		_, err := a.log.Append(id, e)
		return err == nil
	}
	refuse := func(code domain.Code) { add(domain.AttemptEvent{Kind: domain.NotStarted, ReasonCode: code}) }
	if !add(domain.AttemptEvent{Kind: domain.Prepared}) {
		return
	}
	program, err := a.program(spec.Command.Argv[0], files, dir)
	if err != nil {
		refuse(domain.CodeOf(err))
		return
	}
	info, err := files.Stat(spec.Command.WorkingDirectory, false)
	if err == nil && info.Type != workspacefs.Directory {
		err = domain.Errorf(domain.PathConflict, "the working directory is no directory")
	}
	if err != nil {
		refuse(domain.CodeOf(err))
		return
	}
	private := a.private(id)
	home, temporary := filepath.Join(private, "home"), filepath.Join(private, "tmp")
	if err := errors.Join(os.MkdirAll(home, 0o700), os.MkdirAll(temporary, 0o700)); err != nil {
		refuse(domain.Internal)
		return
	}
	o := &observer{add: add, artifacts: a.artifacts, tenant: req.Tenant, process: domain.NewID(domain.Process), ready: make(chan struct{})}
	process := exec.Spec{
		Program: program, Argv: spec.Command.Argv, Dir: filepath.Join(dir, spec.Command.WorkingDirectory),
		Env:     environment(a.config.Path, home, temporary, spec.Command.Environment),
		Timeout: defaultTimeout, Grace: a.config.Grace, OutputLimit: defaultOutput,
	}
	if t := spec.Limits.WallTimeoutMS; t != nil {
		process.Timeout = time.Duration(t.Value) * time.Millisecond
	}
	if l := spec.Limits.OutputBytes; l != nil {
		process.OutputLimit = int64(l.Value)
	}

	// From here to the start nothing may interrupt: either the cancel came before, or it finds the
	// process.
	a.mu.Lock()
	if at.cancelled {
		a.mu.Unlock()
		add(domain.AttemptEvent{Kind: domain.NotStarted, Cancelled: true})
		return
	}
	if err := a.log.Intend(id); err != nil {
		a.mu.Unlock()
		return // The journal failed. The worker reports itself as unavailable.
	}
	at.process, err = a.config.Executor.Start(process, o)
	a.mu.Unlock()
	if err != nil {
		refuse(domain.Internal)
		return
	}
	recorded := add(domain.AttemptEvent{
		Kind: domain.ProcessStarted, Process: o.process, PID: int64(at.process.PID()), BootID: bootID(),
	})
	close(o.ready)
	if !recorded {
		// A process that cannot be recorded must not go on.
		at.process.Stop(domain.Terminate)
	}
	exit := at.process.Wait()
	o.finish()
	add(domain.AttemptEvent{Kind: domain.ProcessExited, Process: o.process, Exit: &exit})
}

func (a *Adapter) private(attempt string) string {
	return filepath.Join(a.config.State, "attempts", attempt)
}

// environment is all that a process gets: nothing of the worker's own (4A-F16). A run may replace
// every variable by its own.
func environment(path []string, home, temporary string, wanted map[string]string) []string {
	all := map[string]string{"PATH": strings.Join(path, ":"), "HOME": home, "TMPDIR": temporary, "LANG": "C.UTF-8"}
	for name, value := range wanted {
		all[name] = value
	}
	var out []string
	for name, value := range all {
		out = append(out, name+"="+value)
	}
	slices.Sort(out)
	return out
}

// observer turns what the executor sees into events. Its calls come one at a time.
type observer struct {
	add       func(domain.AttemptEvent) bool
	artifacts *artifacts.Store
	tenant    string
	process   string
	ready     chan struct{} // Closed when the start is recorded, so that nothing comes before it.
	whole     [2]bytes.Buffer
}

var streams = [2]string{"stdout", "stderr"}

func (o *observer) Output(stream string, offset uint64, content []byte, truncated bool) {
	<-o.ready
	event := domain.AttemptEvent{
		Kind: domain.OutputRecorded, Process: o.process, Stream: stream, Offset: offset, Length: uint64(len(content)), Truncated: truncated,
	}
	if len(content) > 0 {
		ref, err := o.artifacts.Put(o.tenant, "application/octet-stream", content)
		if err != nil {
			// The bytes are lost, and the event says so by having no artifact.
			event.Truncated = true
		} else {
			event.Artifact = &ref
		}
		o.whole[slices.Index(streams[:], stream)].Write(content)
	}
	o.add(event)
}

func (o *observer) Stopping(cause domain.StopCause) {
	<-o.ready
	o.add(domain.AttemptEvent{Kind: domain.Stopping, Cause: cause})
}

// finish stores each stream as one artifact.
func (o *observer) finish() {
	for i, stream := range streams {
		if o.whole[i].Len() == 0 {
			continue
		}
		if ref, err := o.artifacts.Put(o.tenant, "application/octet-stream", o.whole[i].Bytes()); err == nil {
			o.add(domain.AttemptEvent{Kind: domain.ArtifactCreated, Artifact: &ref, Artifacts: "process." + stream})
		}
	}
}

func (a *Adapter) CancelRun(_ context.Context, req domain.CancelRequest) error {
	if req.Mode != domain.Graceful && req.Mode != domain.Terminate {
		return domain.Errorf(domain.Invalid, "unknown way to cancel")
	}
	if err := a.log.Check(req.Run, req.Attempt, req.Token); err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if at := a.live[req.Attempt]; at != nil {
		at.cancelled = true
		if at.process != nil {
			at.process.Stop(req.Mode)
		}
	}
	return nil // One that has ended needs no stop.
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

func (a *Adapter) Cleanup(_ context.Context, run string) (domain.CleanupReport, error) {
	report := domain.NewCleanupReport("run", run)
	// Before the lock as well, which the removal of a large tree holds for long.
	if _, err := a.ended(run); err != nil {
		return report, err
	}
	a.changing.Lock()
	defer a.changing.Unlock()
	attempts, err := a.ended(run)
	if err != nil {
		return report, err
	}
	forget := len(attempts) > 0
	for _, at := range attempts {
		process, there := leftover(at)
		if there {
			// The number may belong to another process by now, so it is reported and not killed. The
			// attempt stays in the journal: no other may start while this process may run. It keeps its
			// files too.
			report.Retained = append(report.Retained, domain.CleanupItem{Kind: "process", Ref: process, Reason: "may_still_run"})
			forget = false
			continue
		}
		if process != "" {
			// Nothing is left of its group. A child that has left the group is seen by nobody.
			report.Retained = append(report.Retained, domain.CleanupItem{Kind: "process_outside_group", Ref: process, Reason: "cannot_be_seen"})
		}
		for _, e := range at.Events {
			if e.Kind == domain.ArtifactCreated {
				report.Retained = append(report.Retained, domain.CleanupItem{Kind: "artifact", Ref: e.Artifact.ID, Reason: "retention"})
			}
		}
		if _, err := os.Lstat(a.private(at.ID)); err != nil {
			continue
		}
		item := domain.CleanupItem{Kind: "attempt_files", Ref: at.ID}
		if err := os.RemoveAll(a.private(at.ID)); err != nil {
			item.Reason = "file_system_error"
			report.Failed = append(report.Failed, item)
		} else {
			report.Removed = append(report.Removed, item)
		}
	}
	if !forget || len(report.Failed) > 0 {
		return report, nil
	}
	return report, a.log.Forget(run)
}

// ended returns the attempts of a run, or refuses if one of them has not ended.
func (a *Adapter) ended(run string) ([]attemptlog.Attempt, error) {
	attempts := a.log.Attempts(func(at attemptlog.Attempt) bool { return at.Run == run })
	if slices.ContainsFunc(attempts, attemptlog.Attempt.Active) {
		return nil, domain.Errorf(domain.Conflict, "an attempt of the run has not ended")
	}
	return attempts, nil
}

// leftover says whether a process that an earlier life of the worker started may still run, and names
// it, or its attempt if there is no name. Only the answer that nobody is in its group counts as its end:
// a number that was given out again blocks, and so does any other error.
func leftover(at attemptlog.Attempt) (ref string, there bool) {
	if at.Phase() != domain.PhaseIndeterminate {
		return "", false
	}
	for _, e := range at.Events {
		if e.Kind != domain.ProcessStarted {
			continue
		}
		if now := bootID(); now != "" && e.BootID != "" && now != e.BootID {
			return "", false // The machine was restarted since, so nothing of it is left at all.
		}
		// The whole group, since a child can outlive the process that was started.
		return e.Process, !errors.Is(syscall.Kill(-int(e.PID), 0), syscall.ESRCH)
	}
	return at.ID, true // It crashed between the intent and the start. Without a number nobody can look.
}
