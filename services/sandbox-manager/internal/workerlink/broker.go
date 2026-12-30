// Package workerlink carries the calls of a backend over the stream that a worker opens. The broker
// sees a connected worker as a backend.Adapter (Link), and the worker serves its adapter (Serve).
package workerlink

import (
	"context"
	"sync"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

const (
	// HeartbeatEvery and Silence are the times of 4A-F03.
	HeartbeatEvery = 10 * time.Second
	Silence        = 30 * time.Second
	// MaxMessage leaves room for a file of 8 MiB.
	MaxMessage = 16 << 20
	// Window is how many events of a subscription a worker may be ahead of what the broker has confirmed.
	Window = 128
)

// BrokerStream is the broker's end of the stream.
type BrokerStream interface {
	Send(*runtimev1.BrokerCommand) error
	Receive() (*runtimev1.WorkerMessage, error)
}

// Link is a connected worker.
type Link struct {
	stream       BrokerStream
	registration domain.Registration
	silence      time.Duration
	sending      sync.Mutex
	done         chan struct{}
	places       chan struct{} // Of the calls that work with files.

	mu      sync.Mutex
	health  domain.Health
	pending map[string]chan *runtimev1.CommandResult
	subs    map[string]*subscription
	err     error
}

type subscription struct {
	events chan domain.AttemptEvent
	// confirmed is the last event that the worker was told about.
	confirmed uint64
}

var _ backend.Adapter = (*Link)(nil)

// Accept reads the first message of a worker. A silence of 0 is the normal one.
func Accept(stream BrokerStream, silence time.Duration) (*Link, error) {
	if silence <= 0 {
		silence = Silence
	}
	first, err := stream.Receive()
	if err != nil {
		return nil, err
	}
	hello := first.GetHello()
	if first.StreamSeq != 1 || hello == nil || hello.JournalId == "" || len(hello.BootId) > 64 {
		return nil, domain.Errorf(domain.Invalid, "the first message of a worker says who it is")
	}
	report := wire.FromReport(hello.Capabilities)
	if err := report.Validate(); err != nil {
		return nil, err
	}
	return &Link{
		stream: stream, silence: silence, done: make(chan struct{}), places: make(chan struct{}, parallel),
		registration: domain.Registration{Build: hello.WorkerBuild, JournalID: hello.JournalId, Capabilities: report, BootID: hello.BootId},
		health:       domain.Health{State: domain.Healthy, ReasonCodes: []string{}, LastHeartbeat: time.Now().UTC()},
		pending:      map[string]chan *runtimev1.CommandResult{}, subs: map[string]*subscription{},
	}, nil
}

// Serve reads the stream until it ends, breaks a rule or stays silent. Then every call fails.
func (l *Link) Serve(ctx context.Context) error {
	failed := make(chan error, 1)
	beat := make(chan struct{}, 1)
	go func() {
		for want := uint64(2); ; want++ {
			m, err := l.stream.Receive()
			if err == nil && m.StreamSeq != want {
				err = domain.Errorf(domain.Invalid, "message %d of a worker came instead of %d", m.StreamSeq, want)
			}
			if err == nil {
				err = l.take(m, beat)
			}
			if err != nil {
				failed <- err
				return
			}
		}
	}()
	silent := time.NewTimer(l.silence)
	defer silent.Stop()
	var err error
	for err == nil {
		select {
		case err = <-failed:
		case <-ctx.Done():
			err = ctx.Err()
		case <-silent.C:
			err = domain.Errorf(domain.BackendUnavailable, "the worker sent no heartbeat for %s", l.silence)
		case <-beat:
			silent.Reset(l.silence)
		}
	}
	l.mu.Lock()
	l.err = err
	l.health.State, l.health.ReasonCodes = domain.Unavailable, []string{"worker.disconnected"}
	close(l.done)
	l.mu.Unlock()
	// Nothing may be sent any more once the caller has given the stream back. What is on its way now ends
	// soon, unless the worker does not read. Then it ends with the stream.
	quiet := make(chan struct{})
	go func() {
		l.sending.Lock()
		defer l.sending.Unlock()
		close(quiet)
	}()
	select {
	case <-quiet:
	case <-time.After(time.Second):
	}
	return err
}

// Done is closed when the worker is gone.
func (l *Link) Done() <-chan struct{} { return l.done }

func (l *Link) take(m *runtimev1.WorkerMessage, beat chan<- struct{}) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	switch body := m.Body.(type) {
	case *runtimev1.WorkerMessage_Heartbeat:
		l.health = wire.FromHealth(body.Heartbeat.GetHealth())
		l.health.LastHeartbeat = time.Now().UTC() // The broker's clock, not the worker's.
		select {
		case beat <- struct{}{}:
		default:
		}
	case *runtimev1.WorkerMessage_Result:
		if answer := l.pending[body.Result.GetCommandId()]; answer != nil {
			delete(l.pending, body.Result.CommandId)
			answer <- body.Result
		}
	case *runtimev1.WorkerMessage_AttemptEvents:
		s := l.subs[body.AttemptEvents.GetSubscriptionId()]
		if s == nil {
			return nil // The broker has stopped listening.
		}
		for _, p := range body.AttemptEvents.Events {
			e, err := wire.FromEvent(p)
			if err != nil {
				return err
			}
			if e.Source > s.confirmed && e.Source-s.confirmed > Window || len(s.events) == cap(s.events) {
				return domain.Errorf(domain.Invalid, "a worker sent more events than it may")
			}
			s.events <- e
		}
		if body.AttemptEvents.End {
			l.drop(body.AttemptEvents.SubscriptionId)
		}
	default:
		return domain.Errorf(domain.Invalid, "a worker sent a message that has no place here")
	}
	return nil
}

func (l *Link) drop(id string) {
	if s := l.subs[id]; s != nil {
		delete(l.subs, id)
		close(s.events)
	}
}

func gone() error {
	return domain.Errorf(domain.BackendUnavailable, "the worker of this backend is not connected")
}

// send passes a command on, unless the stream has ended.
func (l *Link) send(command *runtimev1.BrokerCommand) (err error) {
	l.sending.Lock()
	defer l.sending.Unlock()
	l.mu.Lock()
	ended := l.err != nil
	l.mu.Unlock()
	if ended {
		return gone()
	}
	// The HTTP server panics if the handler of the stream has returned meanwhile. That can happen only if
	// the worker did not read for so long that Serve no longer waited for this.
	defer func() {
		if recover() != nil {
			err = gone()
		}
	}()
	if l.stream.Send(command) != nil {
		return gone()
	}
	return nil
}

// call sends a command and waits for its result.
func (l *Link) call(ctx context.Context, command *runtimev1.BrokerCommand) (*runtimev1.CommandResult, error) {
	command.CommandId = domain.FormatID("cmd", domain.NewUUID())
	answer := make(chan *runtimev1.CommandResult, 1)
	l.mu.Lock()
	if l.err != nil {
		l.mu.Unlock()
		return nil, gone()
	}
	l.pending[command.CommandId] = answer
	l.mu.Unlock()
	defer func() {
		l.mu.Lock()
		delete(l.pending, command.CommandId)
		l.mu.Unlock()
	}()
	if err := l.send(command); err != nil {
		return nil, err
	}
	select {
	case r := <-answer:
		return r, wire.FromError(r.Error)
	case <-l.done:
		return nil, gone()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (l *Link) Register(context.Context) (domain.Registration, error) { return l.registration, nil }

func (l *Link) Capabilities(context.Context) (domain.CapabilityReport, error) {
	return l.registration.Capabilities, nil
}

// Health is what the last heartbeat said, and unavailable once the worker is gone.
func (l *Link) Health(context.Context) (domain.Health, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.health, nil
}

func (l *Link) CreateWorkspace(ctx context.Context, spec domain.WorkspaceSpec) error {
	_, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_PrepareWorkspace{
		PrepareWorkspace: &runtimev1.PrepareWorkspace{
			WorkspaceId: spec.ID, TenantId: spec.Tenant, LocalRoot: spec.LocalRoot,
			Trust: wire.Enum[runtimev1.Trust](runtimev1.Trust_value, "TRUST", spec.Trust),
		},
	}})
	return err
}

func (l *Link) DestroyWorkspace(ctx context.Context, id string) (domain.CleanupReport, error) {
	r, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_DestroyWorkspace{
		DestroyWorkspace: &runtimev1.DestroyWorkspaceCommand{WorkspaceId: id},
	}})
	return wire.FromCleanup(r.GetCleanup()), err
}

func (l *Link) StartRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	r, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_StartAttempt{
		StartAttempt: &runtimev1.StartAttempt{
			RunId: req.Run, AttemptId: req.Attempt, FencingToken: req.Token, Spec: wire.RunSpec(req.Spec),
			SpecHash: req.SpecHash, PreviousAttemptId: req.Previous, TenantId: req.Tenant, Input: req.Input,
		},
	}})
	return wire.FromStatus(r.GetAttempt()), err
}

func (l *Link) ResumeRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error) {
	if req.Previous == "" {
		return domain.AttemptStatus{}, domain.Errorf(domain.Invalid, "a resume names the attempt that it follows")
	}
	return l.StartRun(ctx, req)
}

func (l *Link) CancelRun(ctx context.Context, req domain.CancelRequest) error {
	_, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_CancelAttempt{
		CancelAttempt: &runtimev1.CancelAttempt{
			RunId: req.Run, AttemptId: req.Attempt, FencingToken: req.Token,
			Mode: wire.Enum[runtimev1.CancelMode](runtimev1.CancelMode_value, "CANCEL_MODE", req.Mode),
		},
	}})
	return err
}

func (l *Link) Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error) {
	r, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_QueryAttempt{
		QueryAttempt: &runtimev1.QueryAttempt{RunId: run, AttemptId: attempt},
	}})
	return wire.FromStatus(r.GetAttempt()), err
}

// subscribe asks for the events of an attempt from a number on.
func (l *Link) subscribe(ctx context.Context, run, attempt string, from uint64) (string, *subscription, error) {
	id := domain.FormatID("sub", domain.NewUUID())
	s := &subscription{events: make(chan domain.AttemptEvent, Window), confirmed: from - 1}
	l.mu.Lock()
	l.subs[id] = s
	l.mu.Unlock()
	_, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_SubscribeAttempt{
		SubscribeAttempt: &runtimev1.SubscribeAttempt{RunId: run, AttemptId: attempt, FromSourceSeq: from, SubscriptionId: id},
	}})
	if err != nil {
		l.unsubscribe(id)
	}
	return id, s, err
}

// unsubscribe tells the worker as well, unless it has sent the last event already.
func (l *Link) unsubscribe(id string) {
	l.mu.Lock()
	open := l.subs[id] != nil
	l.drop(id)
	l.mu.Unlock()
	if open {
		l.confirm(&runtimev1.ConfirmEvents{SubscriptionId: id, Stop: true})
	}
}

// confirm needs no answer. If it does not arrive, the connection is lost.
func (l *Link) confirm(c *runtimev1.ConfirmEvents) {
	l.send(&runtimev1.BrokerCommand{
		CommandId: domain.FormatID("cmd", domain.NewUUID()), Body: &runtimev1.BrokerCommand_ConfirmEvents{ConfirmEvents: c},
	})
}

// Events also closes its channel when the worker is gone. Attempt then fails, which tells the two
// apart. Whoever takes an event has dealt with all earlier ones, so those are confirmed to the worker.
func (l *Link) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	id, s, err := l.subscribe(ctx, run, attempt, max(from, 1))
	if err != nil {
		return nil, err
	}
	out := make(chan domain.AttemptEvent)
	go func() {
		defer close(out)
		defer l.unsubscribe(id)
		for {
			var e domain.AttemptEvent
			more := false
			select {
			case e, more = <-s.events:
			case <-l.done:
			case <-ctx.Done():
			}
			if !more {
				return
			}
			select {
			case out <- e:
			case <-l.done:
				return
			case <-ctx.Done():
				return
			}
			l.mu.Lock()
			due := e.Source > s.confirmed && e.Source-s.confirmed > Window/2
			if due {
				s.confirmed = e.Source - 1 // Before the worker hears of it, since it goes on at once.
			}
			l.mu.Unlock()
			if due {
				l.confirm(&runtimev1.ConfirmEvents{SubscriptionId: id, SourceSeq: e.Source - 1})
			}
		}
	}()
	return out, nil
}

func (l *Link) Artifacts(ctx context.Context, run string) ([]domain.ArtifactRef, error) {
	r, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_ListArtifacts{
		ListArtifacts: &runtimev1.ListAttemptArtifacts{RunId: run},
	}})
	refs := []domain.ArtifactRef{}
	for _, a := range r.GetArtifacts().GetArtifacts() {
		refs = append(refs, *wire.FromArtifact(a))
	}
	return refs, err
}

// Artifact takes one of the places for files, since it reads from the disk of the worker as they do.
func (l *Link) Artifact(ctx context.Context, tenant, sha256 string) ([]byte, error) {
	r, err := files{link: l}.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_ReadArtifact{
		ReadArtifact: &runtimev1.ReadArtifact{TenantId: tenant, Sha256: sha256},
	}})
	return r.GetReadArtifact().GetContent(), err
}

func (l *Link) Cleanup(ctx context.Context, run string) (domain.CleanupReport, error) {
	r, err := l.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_CleanupAttempts{
		CleanupAttempts: &runtimev1.CleanupAttempts{RunId: run},
	}})
	return wire.FromCleanup(r.GetCleanup()), err
}

// Files does not ask the worker. The first use says whether the workspace is there.
func (l *Link) Files(workspace string) (backend.Files, error) { return files{l, workspace}, nil }

type files struct {
	link      *Link
	workspace string
}

// call waits for one of the places that the worker has for these calls.
func (f files) call(ctx context.Context, command *runtimev1.BrokerCommand) (*runtimev1.CommandResult, error) {
	select {
	case f.link.places <- struct{}{}:
	case <-f.link.done:
		return nil, gone()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-f.link.places }()
	return f.link.call(ctx, command)
}

func (f files) Read(ctx context.Context, path string, max int64) ([]byte, string, bool, error) {
	r, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_ReadFile{
		ReadFile: &runtimev1.ReadFileRequest{WorkspaceId: f.workspace, Path: path, MaxBytes: uint64(max)},
	}})
	v := r.GetReadFile()
	return v.GetContent(), v.GetSha256(), v.GetTruncated(), err
}

func (f files) List(ctx context.Context, path, after string, limit int) ([]workspacefs.Info, bool, error) {
	r, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_ListFiles{
		ListFiles: &runtimev1.ListFilesRequest{WorkspaceId: f.workspace, Path: path, PageToken: after, PageSize: uint32(limit)},
	}})
	var entries []workspacefs.Info
	for _, i := range r.GetListFiles().GetEntries() {
		entries = append(entries, wire.FromInfo(i))
	}
	return entries, r.GetListFiles().GetNextPageToken() != "", err
}

func (f files) Stat(ctx context.Context, path string, withHash bool) (workspacefs.Info, error) {
	r, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_StatFile{
		StatFile: &runtimev1.StatFileRequest{WorkspaceId: f.workspace, Path: path, WithHash: withHash},
	}})
	return wire.FromInfo(r.GetStatFile().GetInfo()), err
}

func (f files) Create(ctx context.Context, path string, content []byte, parents bool) (string, error) {
	r, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_CreateFile{
		CreateFile: &runtimev1.CreateFileRequest{WorkspaceId: f.workspace, Path: path, Content: content, CreateParents: parents},
	}})
	return r.GetCreateFile().GetSha256(), err
}

func (f files) Edit(ctx context.Context, path, expected string, content []byte) (string, int, int, error) {
	r, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_EditFile{
		EditFile: &runtimev1.EditFileRequest{WorkspaceId: f.workspace, Path: path, ExpectedSha256: expected, Content: content},
	}})
	v := r.GetEditFile()
	return v.GetNewSha256(), int(v.GetLinesAdded()), int(v.GetLinesRemoved()), err
}

func (f files) Delete(ctx context.Context, path, expected string) error {
	_, err := f.call(ctx, &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_DeleteFile{
		DeleteFile: &runtimev1.DeleteFileRequest{WorkspaceId: f.workspace, Path: path, ExpectedSha256: expected},
	}})
	return err
}
