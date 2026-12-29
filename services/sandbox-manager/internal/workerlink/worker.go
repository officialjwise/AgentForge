package workerlink

import (
	"context"
	"sync"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// WorkerStream is the worker's end of the stream.
type WorkerStream interface {
	Send(*runtimev1.WorkerMessage) error
	Receive() (*runtimev1.BrokerCommand, error)
}

// At most this many commands that work with files are done at the same time.
const parallel = 64

type worker struct {
	adapter backend.Adapter
	stream  WorkerStream
	ctx     context.Context
	mu      sync.Mutex
	seq     uint64
}

// Serve lets the broker use an adapter until the stream ends. What runs goes on after that. An every
// of 0 is the normal time between heartbeats.
func Serve(ctx context.Context, stream WorkerStream, adapter backend.Adapter, every time.Duration) error {
	if every <= 0 {
		every = HeartbeatEvery
	}
	registration, err := adapter.Register(ctx)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	w := &worker{adapter: adapter, stream: stream, ctx: ctx}
	if err := w.send(&runtimev1.WorkerMessage{Body: &runtimev1.WorkerMessage_Hello{Hello: hello(registration)}}); err != nil {
		return err
	}
	var busy sync.WaitGroup
	defer busy.Wait()
	defer cancel()
	busy.Go(func() { w.beat(every) })
	places := make(chan struct{}, parallel)
	for {
		command, err := stream.Receive()
		if err != nil {
			return err
		}
		// This loop never waits, or it would not get to the command that stops a run. The broker keeps to
		// the number of places, so they are full only if work goes on that nobody waits for any more.
		limited := usesFiles(command)
		if limited {
			select {
			case places <- struct{}{}:
			default:
				full := domain.Errorf(domain.BackendUnavailable, "this worker is busy with files")
				busy.Go(func() { w.answer(command.CommandId, &runtimev1.CommandResult{Error: wire.Error(full)}) })
				continue
			}
		}
		busy.Go(func() {
			result := w.work(command)
			if limited {
				<-places // Before the answer, since the next call may follow at once.
			}
			w.answer(command.CommandId, result)
			if s := command.GetSubscribeAttempt(); s != nil && result.Error == nil {
				busy.Go(func() { w.pass(s) })
			}
		})
	}
}

func usesFiles(command *runtimev1.BrokerCommand) bool {
	switch command.Body.(type) {
	case *runtimev1.BrokerCommand_ReadFile, *runtimev1.BrokerCommand_ListFiles, *runtimev1.BrokerCommand_StatFile,
		*runtimev1.BrokerCommand_CreateFile, *runtimev1.BrokerCommand_EditFile, *runtimev1.BrokerCommand_DeleteFile:
		return true
	}
	return false
}

func hello(r domain.Registration) *runtimev1.Hello {
	return &runtimev1.Hello{WorkerBuild: r.Build, JournalId: r.JournalID, Capabilities: wire.Report(r.Capabilities), BootId: r.BootID}
}

// send gives a message its number. Messages go out in the order of their numbers.
func (w *worker) send(m *runtimev1.WorkerMessage) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.seq++
	m.StreamSeq = w.seq
	return w.stream.Send(m)
}

func (w *worker) answer(command string, result *runtimev1.CommandResult) {
	result.CommandId = command
	w.send(&runtimev1.WorkerMessage{Body: &runtimev1.WorkerMessage_Result{Result: result}})
}

func (w *worker) beat(every time.Duration) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		health, err := w.adapter.Health(w.ctx)
		if err != nil {
			health = domain.Health{State: domain.Unavailable, ReasonCodes: []string{"worker.health_failed"}}
		}
		m := &runtimev1.Heartbeat{SentAt: timestamppb.Now(), Health: wire.Health(health)}
		if w.send(&runtimev1.WorkerMessage{Body: &runtimev1.WorkerMessage_Heartbeat{Heartbeat: m}}) != nil {
			return
		}
		select {
		case <-tick.C:
		case <-w.ctx.Done():
			return
		}
	}
}

// pass sends the events of an attempt until nothing can follow.
func (w *worker) pass(s *runtimev1.SubscribeAttempt) {
	events, err := w.adapter.Events(w.ctx, s.RunId, s.AttemptId, s.FromSourceSeq)
	if err == nil {
		for e := range events {
			m := &runtimev1.AttemptEvents{SubscriptionId: s.SubscriptionId, Events: []*runtimev1.AttemptEvent{wire.Event(e)}}
			if w.send(&runtimev1.WorkerMessage{Body: &runtimev1.WorkerMessage_AttemptEvents{AttemptEvents: m}}) != nil {
				return
			}
		}
	}
	if w.ctx.Err() == nil {
		end := &runtimev1.AttemptEvents{SubscriptionId: s.SubscriptionId, End: true}
		w.send(&runtimev1.WorkerMessage{Body: &runtimev1.WorkerMessage_AttemptEvents{AttemptEvents: end}})
	}
}

// work does one command.
func (w *worker) work(command *runtimev1.BrokerCommand) *runtimev1.CommandResult {
	r := &runtimev1.CommandResult{}
	if err := w.dispatch(command, r); err != nil {
		return &runtimev1.CommandResult{Error: wire.Error(err)}
	}
	return r
}

func (w *worker) dispatch(command *runtimev1.BrokerCommand, r *runtimev1.CommandResult) error {
	if err := wire.Known(command); err != nil {
		return err
	}
	ctx := w.ctx
	files := func(workspace string, use func(backend.Files) error) error {
		f, err := w.adapter.Files(workspace)
		if err != nil {
			return err
		}
		return use(f)
	}
	switch c := command.Body.(type) {
	case *runtimev1.BrokerCommand_PrepareWorkspace:
		p := c.PrepareWorkspace
		return w.adapter.CreateWorkspace(ctx, domain.WorkspaceSpec{
			ID: p.WorkspaceId, Tenant: p.TenantId, Trust: wire.Name[domain.Trust]("TRUST", p.Trust), LocalRoot: p.LocalRoot,
		})
	case *runtimev1.BrokerCommand_DestroyWorkspace:
		report, err := w.adapter.DestroyWorkspace(ctx, c.DestroyWorkspace.WorkspaceId)
		r.Detail = &runtimev1.CommandResult_Cleanup{Cleanup: wire.Cleanup(report)}
		return err
	case *runtimev1.BrokerCommand_StartAttempt:
		s := c.StartAttempt
		spec, err := wire.FromRunSpec(s.Spec)
		if err != nil {
			return err
		}
		req := domain.StartRequest{
			Tenant: s.TenantId, Run: s.RunId, Attempt: s.AttemptId, Previous: s.PreviousAttemptId, Token: s.FencingToken,
			Spec: spec, SpecHash: s.SpecHash,
		}
		start := w.adapter.StartRun
		if req.Previous != "" {
			start = w.adapter.ResumeRun
		}
		status, err := start(ctx, req)
		r.Detail = &runtimev1.CommandResult_Attempt{Attempt: wire.Status(status)}
		return err
	case *runtimev1.BrokerCommand_CancelAttempt:
		s := c.CancelAttempt
		return w.adapter.CancelRun(ctx, domain.CancelRequest{
			Run: s.RunId, Attempt: s.AttemptId, Token: s.FencingToken, Mode: wire.Name[domain.CancelMode]("CANCEL_MODE", s.Mode),
		})
	case *runtimev1.BrokerCommand_QueryAttempt:
		status, err := w.adapter.Attempt(ctx, c.QueryAttempt.RunId, c.QueryAttempt.AttemptId)
		r.Detail = &runtimev1.CommandResult_Attempt{Attempt: wire.Status(status)}
		return err
	case *runtimev1.BrokerCommand_SubscribeAttempt:
		s := c.SubscribeAttempt
		status, err := w.adapter.Attempt(ctx, s.RunId, s.AttemptId)
		if err == nil && status.Phase == domain.PhaseUnknown {
			err = domain.Errorf(domain.NotFound, "this backend does not know the attempt")
		}
		r.Detail = &runtimev1.CommandResult_Attempt{Attempt: wire.Status(status)}
		return err // The events follow after this result.
	case *runtimev1.BrokerCommand_CleanupAttempts:
		report, err := w.adapter.Cleanup(ctx, c.CleanupAttempts.RunId)
		r.Detail = &runtimev1.CommandResult_Cleanup{Cleanup: wire.Cleanup(report)}
		return err
	case *runtimev1.BrokerCommand_ListArtifacts:
		refs, err := w.adapter.Artifacts(ctx, c.ListArtifacts.RunId)
		list := &runtimev1.ListArtifactsResponse{}
		for _, ref := range refs {
			list.Artifacts = append(list.Artifacts, wire.Artifact(&ref))
		}
		r.Detail = &runtimev1.CommandResult_Artifacts{Artifacts: list}
		return err
	case *runtimev1.BrokerCommand_ReadFile:
		return files(c.ReadFile.WorkspaceId, func(f backend.Files) error {
			content, digest, truncated, err := f.Read(ctx, c.ReadFile.Path, int64(min(c.ReadFile.MaxBytes, 1<<40)))
			r.Detail = &runtimev1.CommandResult_ReadFile{
				ReadFile: &runtimev1.ReadFileResponse{Content: content, Sha256: digest, Truncated: truncated},
			}
			return err
		})
	case *runtimev1.BrokerCommand_ListFiles:
		return files(c.ListFiles.WorkspaceId, func(f backend.Files) error {
			entries, more, err := f.List(ctx, c.ListFiles.Path, c.ListFiles.PageToken, int(min(c.ListFiles.PageSize, 1<<20)))
			list := &runtimev1.ListFilesResponse{}
			for _, e := range entries {
				list.Entries = append(list.Entries, wire.Info(e))
			}
			if more {
				list.NextPageToken = workspacefs.NameOf(entries[len(entries)-1].Path)
			}
			r.Detail = &runtimev1.CommandResult_ListFiles{ListFiles: list}
			return err
		})
	case *runtimev1.BrokerCommand_StatFile:
		return files(c.StatFile.WorkspaceId, func(f backend.Files) error {
			info, err := f.Stat(ctx, c.StatFile.Path, c.StatFile.WithHash)
			r.Detail = &runtimev1.CommandResult_StatFile{StatFile: &runtimev1.StatFileResponse{Info: wire.Info(info)}}
			return err
		})
	case *runtimev1.BrokerCommand_CreateFile:
		return files(c.CreateFile.WorkspaceId, func(f backend.Files) error {
			digest, err := f.Create(ctx, c.CreateFile.Path, c.CreateFile.Content, c.CreateFile.CreateParents)
			r.Detail = &runtimev1.CommandResult_CreateFile{CreateFile: &runtimev1.CreateFileResponse{Sha256: digest}}
			return err
		})
	case *runtimev1.BrokerCommand_EditFile:
		return files(c.EditFile.WorkspaceId, func(f backend.Files) error {
			digest, added, removed, err := f.Edit(ctx, c.EditFile.Path, c.EditFile.ExpectedSha256, c.EditFile.Content)
			r.Detail = &runtimev1.CommandResult_EditFile{EditFile: &runtimev1.EditFileResponse{
				NewSha256: digest, LinesAdded: uint32(added), LinesRemoved: uint32(removed),
			}}
			return err
		})
	case *runtimev1.BrokerCommand_DeleteFile:
		return files(c.DeleteFile.WorkspaceId, func(f backend.Files) error {
			r.Detail = &runtimev1.CommandResult_DeleteFile{DeleteFile: &runtimev1.DeleteFileResponse{}}
			return f.Delete(ctx, c.DeleteFile.Path, c.DeleteFile.ExpectedSha256)
		})
	}
	return domain.Errorf(domain.Invalid, "this worker does not know the command")
}
