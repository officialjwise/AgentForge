package broker

import (
	"context"
	"encoding/base64"
	"encoding/json"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/durationpb"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// callers implements CallerService: it converts, and the broker decides.
type callers struct{ b *Broker }

// answer wraps a message, or passes the error on.
func answer[T any](m *T, err error) (*connect.Response[T], error) {
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(m), nil
}

// Page tokens name the last entry. They are opaque to callers.
func pageSize(n uint32) int {
	if n == 0 {
		return 100
	}
	return int(min(n, 500))
}

func pageToken(last string) string { return base64.RawURLEncoding.EncodeToString([]byte(last)) }

func fromPageToken(token string) (string, error) {
	last, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(last) > 4096 {
		return "", domain.Errorf(domain.Invalid, "this is not a page token")
	}
	return string(last), nil
}

// ---- Backends ------------------------------------------------------------------------------------

func toBackend(t store.Backend) *runtimev1.Backend {
	return &runtimev1.Backend{
		BackendId: t.ID, TenantId: t.Tenant, Name: t.Name, Kind: wire.Enum[runtimev1.BackendKind](runtimev1.BackendKind_value, "BACKEND_KIND", t.Kind),
		Capabilities: wire.Report(t.Report), Health: wire.Health(t.Health), RegisteredAt: wire.Time(t.Created), Version: uint64(t.Version),
		Connected: t.Connected,
	}
}

func (s *callers) ListBackends(ctx context.Context, q *connect.Request[runtimev1.ListBackendsRequest]) (*connect.Response[runtimev1.ListBackendsResponse], error) {
	after, err := fromPageToken(q.Msg.PageToken)
	if err != nil {
		return nil, err
	}
	size, out := pageSize(q.Msg.PageSize), &runtimev1.ListBackendsResponse{}
	err = s.b.Store.In(ctx, from(ctx).Tenant, func(tx *store.Tx) error {
		all, err := tx.Backends(ctx, after, size+1)
		for i, t := range all {
			if i == size {
				out.NextPageToken = pageToken(all[i-1].Name)
				break
			}
			out.Backends = append(out.Backends, toBackend(t))
		}
		return err
	})
	return answer(out, err)
}

func (s *callers) GetBackend(ctx context.Context, q *connect.Request[runtimev1.GetBackendRequest]) (*connect.Response[runtimev1.Backend], error) {
	var t store.Backend
	err := s.b.Store.In(ctx, from(ctx).Tenant, func(tx *store.Tx) (err error) {
		t, err = tx.Backend(ctx, q.Msg.BackendId, false)
		return err
	})
	return answer(toBackend(t), err)
}

func toAuthorization(a store.Authorization) *runtimev1.LocalAuthorization {
	out := &runtimev1.LocalAuthorization{
		LocalAuthorizationId: a.ID, BackendId: a.Backend, PrincipalId: a.Principal, RootPath: a.Root, CreatedAt: wire.Time(a.Created),
	}
	if a.Revoked != nil {
		out.RevokedAt = wire.Time(*a.Revoked)
	}
	return out
}

func (s *callers) AuthorizeLocalRoot(ctx context.Context, q *connect.Request[runtimev1.AuthorizeLocalRootRequest]) (*connect.Response[runtimev1.LocalAuthorization], error) {
	a, err := s.b.AuthorizeRoot(ctx, from(ctx).Tenant, q.Msg.BackendId, q.Msg.RootPath, q.Msg.DecisionRef)
	return answer(toAuthorization(a), err)
}

func (s *callers) RevokeLocalAuthorization(ctx context.Context, q *connect.Request[runtimev1.RevokeLocalAuthorizationRequest]) (*connect.Response[runtimev1.LocalAuthorization], error) {
	c := from(ctx)
	a, err := s.b.RevokeRoot(ctx, c.Tenant, q.Msg.LocalAuthorizationId, c.Service)
	return answer(toAuthorization(a), err)
}

// ---- Workspaces ----------------------------------------------------------------------------------

func toWorkspace(w store.Workspace, t store.Backend) *runtimev1.Workspace {
	return &runtimev1.Workspace{
		WorkspaceId: w.ID, TenantId: w.Tenant, ProjectId: w.Project, BackendId: w.Backend,
		State: wire.Enum[runtimev1.WorkspaceState](runtimev1.WorkspaceState_value, "WORKSPACE_STATE", w.State),
		Trust: wire.Enum[runtimev1.Trust](runtimev1.Trust_value, "TRUST", w.Trust), IdleTtl: durationpb.New(w.IdleTTL),
		LastActivityAt: wire.Time(w.LastActivity), HoldReason: w.HoldReason, CreatedAt: wire.Time(w.Created), Version: uint64(w.Version),
		IsolationLevel: wire.Enum[runtimev1.IsolationLevel](runtimev1.IsolationLevel_value, "ISOLATION_LEVEL", t.Report.Isolation.Value),
	}
}

func (s *callers) CreateWorkspace(ctx context.Context, q *connect.Request[runtimev1.CreateWorkspaceRequest]) (*connect.Response[runtimev1.Workspace], error) {
	spec := q.Msg.Spec
	r := WorkspaceRequest{
		Origin: origin(ctx, q.Msg.TraceContext), Key: q.Msg.IdempotencyKey, Decision: q.Msg.DecisionRef,
		Project: spec.GetProjectId(), Backend: spec.GetBackendId(), Trust: wire.Name[domain.Trust]("TRUST", spec.GetTrust()),
		Authorization: spec.GetLocalAuthorizationId(),
	}
	if ttl := spec.GetIdleTtl(); ttl != nil {
		if ttl.CheckValid() != nil || ttl.AsDuration() <= 0 {
			return nil, domain.Errorf(domain.Invalid, "the idle time is not valid")
		}
		r.IdleTTL = ttl.AsDuration()
	}
	tenant := from(ctx).Tenant
	w, err := s.b.CreateWorkspace(ctx, tenant, r)
	if err != nil {
		return nil, err
	}
	return s.workspace(ctx, w.ID)
}

func (s *callers) workspace(ctx context.Context, id string) (*connect.Response[runtimev1.Workspace], error) {
	w, t, err := s.b.Workspace(ctx, from(ctx).Tenant, id)
	return answer(toWorkspace(w, t), err)
}

func (s *callers) GetWorkspace(ctx context.Context, q *connect.Request[runtimev1.GetWorkspaceRequest]) (*connect.Response[runtimev1.Workspace], error) {
	return s.workspace(ctx, q.Msg.WorkspaceId)
}

func (s *callers) DestroyWorkspace(ctx context.Context, q *connect.Request[runtimev1.DestroyWorkspaceRequest]) (*connect.Response[runtimev1.CleanupReport], error) {
	r, err := s.b.DestroyWorkspace(ctx, from(ctx).Tenant, q.Msg.WorkspaceId, int64(q.Msg.ExpectedVersion))
	return answer(wire.Cleanup(r), err)
}

func (s *callers) hold(ctx context.Context, id string, hold bool, reason string) (*connect.Response[runtimev1.Workspace], error) {
	c := from(ctx)
	w, t, err := s.b.Hold(ctx, c.Tenant, id, hold, reason, c.Service)
	return answer(toWorkspace(w, t), err)
}

func (s *callers) QuarantineWorkspace(ctx context.Context, q *connect.Request[runtimev1.QuarantineWorkspaceRequest]) (*connect.Response[runtimev1.Workspace], error) {
	return s.hold(ctx, q.Msg.WorkspaceId, true, q.Msg.Reason)
}

func (s *callers) ReleaseWorkspace(ctx context.Context, q *connect.Request[runtimev1.ReleaseWorkspaceRequest]) (*connect.Response[runtimev1.Workspace], error) {
	return s.hold(ctx, q.Msg.WorkspaceId, false, q.Msg.Reason)
}

// ---- Runs ----------------------------------------------------------------------------------------

func toAttempt(run string, a store.Attempt) *runtimev1.Attempt {
	out := &runtimev1.Attempt{
		AttemptId: a.ID, RunId: run, AttemptNo: uint32(a.No), ParentAttemptId: a.Parent, BackendId: a.Backend, FencingToken: a.Token,
		State: wire.Enum[runtimev1.AttemptState](runtimev1.AttemptState_value, "ATTEMPT_STATE", a.State), Exit: wire.Exit(a.Exit), DecisionRef: a.Decision,
		Recovered: a.Recovered,
	}
	if a.Started != nil {
		out.StartedAt = wire.Time(*a.Started)
	}
	if a.Ended != nil {
		out.EndedAt = wire.Time(*a.Ended)
	}
	return out
}

func toRun(r store.Run, attempts []store.Attempt) *runtimev1.Run {
	out := &runtimev1.Run{
		RunId: r.ID, TenantId: r.Tenant, ProjectId: r.Project, PrincipalId: r.Principal, WorkspaceId: r.Workspace, BackendId: r.Backend,
		IdempotencyKey: r.Key, SpecHash: r.SpecHash, DecisionRef: r.Last.Decision,
		State:     wire.Enum[runtimev1.RunState](runtimev1.RunState_value, "RUN_STATE", r.State),
		Result:    wire.Enum[runtimev1.RunResult](runtimev1.RunResult_value, "RUN_RESULT", r.Result),
		CreatedAt: wire.Time(r.Created), UpdatedAt: wire.Time(r.Updated), Version: uint64(r.Version), ReasonCode: string(r.Reason), Mode: r.Mode,
		NeedsAttention: r.State == statemachine.RunUnknownOutcome, LastSeq: uint64(r.LastSeq),
	}
	for _, a := range attempts {
		out.Attempts = append(out.Attempts, toAttempt(r.ID, a))
	}
	return out
}

// run reads a run again, so that every answer has all attempts and one version of the truth.
func (s *callers) run(ctx context.Context, id string, err error) (*connect.Response[runtimev1.Run], error) {
	if err != nil {
		return nil, err
	}
	tenant := from(ctx).Tenant
	r, attempts, err := s.b.Run(ctx, tenant, id)
	if err != nil {
		return nil, err
	}
	out := toRun(r, attempts)
	err = s.b.Store.In(ctx, tenant, func(tx *store.Tx) error {
		settled, err := tx.Settlement(ctx, r.Last.ID)
		if err == nil {
			out.Settlement = toSettlement(settled)
		}
		return err
	})
	if domain.Is(err, domain.NotFound) {
		err = nil
	}
	return answer(out, err)
}

func toSettlement(s store.Settlement) *runtimev1.RunSettlement {
	out := &runtimev1.RunSettlement{
		AttemptId: s.Attempt, DecisionRef: s.Decision, PrincipalId: s.Principal, Statement: statement(string(s.Statement)),
		SettledAt: wire.Time(s.At), Worker: string(s.Worker),
	}
	if s.Contradicted != nil {
		out.ContradictedAt = wire.Time(*s.Contradicted)
	}
	return out
}

func statement(s string) runtimev1.SettlementStatement {
	return wire.Enum[runtimev1.SettlementStatement](runtimev1.SettlementStatement_value, "SETTLEMENT_STATEMENT", s)
}

func (s *callers) SettleRun(ctx context.Context, q *connect.Request[runtimev1.SettleRunRequest]) (*connect.Response[runtimev1.Run], error) {
	// A field that this build does not know could change what the person stated.
	if err := wire.Known(q.Msg); err != nil {
		return nil, err
	}
	c := from(ctx)
	r, err := s.b.SettleRun(ctx, c.Tenant, SettleRequest{
		Run: q.Msg.RunId, Attempt: q.Msg.AttemptId, Decision: q.Msg.DecisionRef, Reason: q.Msg.Reason, Service: c.Service,
		Statement: wire.Name[domain.Statement]("SETTLEMENT_STATEMENT", q.Msg.Statement), SeenSeq: q.Msg.SeenSeq, SeenReport: q.Msg.SeenCleanupId,
	})
	return s.run(ctx, r.ID, err)
}

func (s *callers) CreateRun(ctx context.Context, q *connect.Request[runtimev1.CreateRunRequest]) (*connect.Response[runtimev1.Run], error) {
	spec, err := wire.FromRunSpec(q.Msg.Spec)
	if err != nil {
		return nil, err
	}
	r, err := s.b.CreateRun(ctx, from(ctx).Tenant, RunRequest{
		Origin: origin(ctx, q.Msg.TraceContext), Key: q.Msg.IdempotencyKey, Decision: q.Msg.DecisionRef, Spec: spec,
		Input: q.Msg.Input,
	})
	return s.run(ctx, r.ID, err)
}

func (s *callers) GetRun(ctx context.Context, q *connect.Request[runtimev1.GetRunRequest]) (*connect.Response[runtimev1.Run], error) {
	return s.run(ctx, q.Msg.RunId, nil)
}

func (s *callers) CancelRun(ctx context.Context, q *connect.Request[runtimev1.CancelRunRequest]) (*connect.Response[runtimev1.Run], error) {
	c, mode := from(ctx), wire.Name[domain.CancelMode]("CANCEL_MODE", q.Msg.Mode)
	r, err := s.b.CancelRun(ctx, c.Tenant, q.Msg.RunId, mode, c.Service)
	return s.run(ctx, r.ID, err)
}

func (s *callers) ResumeRun(ctx context.Context, q *connect.Request[runtimev1.ResumeRunRequest]) (*connect.Response[runtimev1.Run], error) {
	r, err := s.b.ResumeRun(ctx, from(ctx).Tenant, q.Msg.RunId, q.Msg.PreviousAttemptId, q.Msg.DecisionRef)
	return s.run(ctx, r.ID, err)
}

func (s *callers) ListArtifacts(ctx context.Context, q *connect.Request[runtimev1.ListArtifactsRequest]) (*connect.Response[runtimev1.ListArtifactsResponse], error) {
	after, err := fromPageToken(q.Msg.PageToken)
	if err != nil {
		return nil, err
	}
	size, out := pageSize(q.Msg.PageSize), &runtimev1.ListArtifactsResponse{}
	err = s.b.Store.In(ctx, from(ctx).Tenant, func(tx *store.Tx) error {
		if _, err := tx.Run(ctx, q.Msg.RunId, false); err != nil {
			return err
		}
		all, err := tx.Artifacts(ctx, q.Msg.RunId, after, size+1)
		for i := range all {
			if i == size {
				out.NextPageToken = pageToken(all[i-1].ID)
				break
			}
			out.Artifacts = append(out.Artifacts, shown(ctx, wire.Artifact(&all[i])))
		}
		return err
	})
	return answer(out, err)
}

// shown takes the digest away from a caller who may not read the output. A part of an output can be a few
// bytes long, and whoever knows its digest and its length can find out by trying what it says.
func shown(ctx context.Context, a *runtimev1.ArtifactRef) *runtimev1.ArtifactRef {
	if a != nil && !from(ctx).May(auth.ReadOutput) {
		a.Sha256 = ""
	}
	return a
}

func (s *callers) GetCleanupReport(ctx context.Context, q *connect.Request[runtimev1.GetCleanupReportRequest]) (*connect.Response[runtimev1.CleanupReport], error) {
	kind := domain.Run
	if _, err := domain.ParseID(domain.Workspace, q.Msg.ScopeId); err == nil {
		kind = domain.Workspace
	}
	var r domain.CleanupReport
	err := s.b.Store.In(ctx, from(ctx).Tenant, func(tx *store.Tx) (err error) {
		r, err = tx.LastCleanup(ctx, kind, q.Msg.ScopeId)
		return err
	})
	return answer(wire.Cleanup(r), err)
}

// ---- Events --------------------------------------------------------------------------------------

func (s *callers) StreamRunEvents(ctx context.Context, q *connect.Request[runtimev1.StreamRunEventsRequest], stream *connect.ServerStream[runtimev1.RunEvent]) error {
	if err := wire.Known(q.Msg); err != nil {
		return err
	}
	return s.b.Events(ctx, from(ctx).Tenant, q.Msg.RunId, q.Msg.FromSeq, !q.Msg.NoFollow, func(r store.Run, some []store.Event) error {
		for _, e := range some {
			m, err := toEvent(r, e)
			if err != nil {
				return err
			}
			shown(ctx, m.GetOutputRecorded().GetArtifact())
			shown(ctx, m.GetArtifactCreated().GetArtifact())
			if err := stream.Send(m); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *callers) StreamRunOutput(ctx context.Context, q *connect.Request[runtimev1.StreamRunOutputRequest], stream *connect.ServerStream[runtimev1.RunOutput]) error {
	if err := wire.Known(q.Msg); err != nil {
		return err
	}
	request := OutputRequest{
		Run: q.Msg.RunId, Attempt: q.Msg.AttemptId, Stream: wire.Name[string]("STREAM", q.Msg.Stream), From: q.Msg.FromByte, Follow: !q.Msg.NoFollow,
	}
	return s.b.Output(ctx, from(ctx).Tenant, request, func(p Piece) error {
		return within(ctx, s.b.Reader, func() error {
			return stream.Send(&runtimev1.RunOutput{
				AttemptId: p.Attempt, Stream: q.Msg.Stream, ByteOffset: p.Offset, Content: p.Content, MissingBytes: p.Missing, Truncated: p.Cut,
			})
		})
	})
}

func text(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// toEvent converts a stored event. What is in the database is what the outbox carries.
func toEvent(r store.Run, e store.Event) (*runtimev1.RunEvent, error) {
	out := &runtimev1.RunEvent{
		RunId: r.ID, AttemptId: e.Attempt, Seq: uint64(e.Seq), EventId: e.ID, OccurredAt: wire.Time(e.OccurredAt), TenantId: r.Tenant,
		TraceContext: &runtimev1.TraceContext{Traceparent: r.Traceparent},
	}
	var err error
	read := func(into any) { err = json.Unmarshal(e.Payload, into) }
	state := func(s string) runtimev1.RunState {
		return wire.Enum[runtimev1.RunState](runtimev1.RunState_value, "RUN_STATE", s)
	}
	switch e.Type {
	case events.RunStateChanged:
		var d events.StateChange
		read(&d)
		out.Payload = &runtimev1.RunEvent_StateChanged{StateChanged: &runtimev1.RunStateChanged{
			FromState: state(text(d.From)), ToState: state(d.To), ReasonCode: text(d.Reason),
			Result: wire.Enum[runtimev1.RunResult](runtimev1.RunResult_value, "RUN_RESULT", text(d.Result)),
		}}
	case events.ProcessStarted:
		var d events.Started
		read(&d)
		out.Payload = &runtimev1.RunEvent_ProcessStarted{ProcessStarted: wire.Started(domain.AttemptEvent{
			Process: d.Process, PID: d.PID, BootID: text(d.BootID), Program: d.Program,
		})}
	case events.OutputRecorded:
		var d events.Output
		read(&d)
		out.Payload = &runtimev1.RunEvent_OutputRecorded{OutputRecorded: wire.Output(domain.AttemptEvent{
			Process: d.Process, Stream: d.Stream, Offset: d.Offset, Length: d.Length, Artifact: d.Artifact, Truncated: d.Truncated,
		})}
	case events.ProcessExited:
		var d events.Exited
		read(&d)
		exit := d.Exit.Exit()
		out.Payload = &runtimev1.RunEvent_ProcessExited{ProcessExited: &runtimev1.ProcessExited{
			ProcessId: d.Process, Exit: wire.Exit(&exit), Recovered: d.Recovered,
		}}
	case events.ArtifactCreated:
		var d events.Artifact
		read(&d)
		out.Payload = &runtimev1.RunEvent_ArtifactCreated{ArtifactCreated: &runtimev1.ArtifactCreated{Artifact: wire.Artifact(&d.Artifact), Kind: d.Kind}}
	case events.CleanupCompleted:
		var d events.Cleaned
		read(&d)
		out.Payload = &runtimev1.RunEvent_CleanupCompleted{CleanupCompleted: &runtimev1.CleanupCompleted{
			CleanupId: d.Cleanup, Removed: uint32(d.Removed), Retained: uint32(d.Retained), Failed: uint32(d.Failed),
		}}
	case events.RunSettled:
		var d events.Settled
		read(&d)
		out.Payload = &runtimev1.RunEvent_Settled{Settled: &runtimev1.RunSettled{
			DecisionRef: d.Decision, PrincipalId: d.Principal, Statement: statement(d.Statement), Worker: d.Worker,
		}}
	case events.SettlementContradicted:
		var d events.Contradicted
		read(&d)
		out.Payload = &runtimev1.RunEvent_SettlementContradicted{SettlementContradicted: &runtimev1.SettlementContradicted{
			AttemptId: d.Attempt, Statement: statement(d.Statement),
		}}
	default:
		return nil, domain.Errorf(domain.Internal, "an event of the unknown type %s is stored", e.Type)
	}
	return out, err
}

// ---- Files ---------------------------------------------------------------------------------------

func (s *callers) files(ctx context.Context, workspace string, f func(context.Context, backend.Files) (*events.FileChange, error)) error {
	c := from(ctx)
	return s.b.files(ctx, c.Tenant, workspace, c.Caller, f)
}

func (s *callers) ReadFile(ctx context.Context, q *connect.Request[runtimev1.ReadFileRequest]) (*connect.Response[runtimev1.ReadFileResponse], error) {
	out := &runtimev1.ReadFileResponse{}
	err := s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (_ *events.FileChange, err error) {
		out.Content, out.Sha256, out.Truncated, err = f.Read(ctx, q.Msg.Path, int64(min(q.Msg.MaxBytes, 1<<40)))
		return nil, err
	})
	return answer(out, err)
}

func (s *callers) ListFiles(ctx context.Context, q *connect.Request[runtimev1.ListFilesRequest]) (*connect.Response[runtimev1.ListFilesResponse], error) {
	after, err := fromPageToken(q.Msg.PageToken)
	if err != nil {
		return nil, err
	}
	out := &runtimev1.ListFilesResponse{}
	err = s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		entries, more, err := f.List(ctx, q.Msg.Path, after, pageSize(q.Msg.PageSize))
		for _, e := range entries {
			out.Entries = append(out.Entries, wire.Info(e))
		}
		if more && len(entries) > 0 {
			out.NextPageToken = pageToken(workspacefs.NameOf(entries[len(entries)-1].Path))
		}
		return nil, err
	})
	return answer(out, err)
}

func (s *callers) StatFile(ctx context.Context, q *connect.Request[runtimev1.StatFileRequest]) (*connect.Response[runtimev1.StatFileResponse], error) {
	out := &runtimev1.StatFileResponse{}
	err := s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		info, err := f.Stat(ctx, q.Msg.Path, q.Msg.WithHash)
		out.Info = wire.Info(info)
		return nil, err
	})
	return answer(out, err)
}

func (s *callers) CreateFile(ctx context.Context, q *connect.Request[runtimev1.CreateFileRequest]) (*connect.Response[runtimev1.CreateFileResponse], error) {
	out := &runtimev1.CreateFileResponse{}
	err := s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (_ *events.FileChange, err error) {
		out.Sha256, err = f.Create(ctx, q.Msg.Path, q.Msg.Content, q.Msg.CreateParents)
		return &events.FileChange{Path: q.Msg.Path, Operation: "created", New: events.Text(out.Sha256)}, err
	})
	return answer(out, err)
}

func (s *callers) EditFile(ctx context.Context, q *connect.Request[runtimev1.EditFileRequest]) (*connect.Response[runtimev1.EditFileResponse], error) {
	out := &runtimev1.EditFileResponse{}
	err := s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		digest, added, removed, err := f.Edit(ctx, q.Msg.Path, q.Msg.ExpectedSha256, q.Msg.Content)
		out.NewSha256, out.LinesAdded, out.LinesRemoved = digest, uint32(added), uint32(removed)
		return &events.FileChange{Path: q.Msg.Path, Operation: "edited", Old: events.Text(q.Msg.ExpectedSha256), New: events.Text(digest)}, err
	})
	return answer(out, err)
}

func (s *callers) DeleteFile(ctx context.Context, q *connect.Request[runtimev1.DeleteFileRequest]) (*connect.Response[runtimev1.DeleteFileResponse], error) {
	err := s.files(ctx, q.Msg.WorkspaceId, func(ctx context.Context, f backend.Files) (*events.FileChange, error) {
		// Without the expected digest the old one is not known, and null says so.
		return &events.FileChange{Path: q.Msg.Path, Operation: "deleted", Old: events.Text(q.Msg.ExpectedSha256)}, f.Delete(ctx, q.Msg.Path, q.Msg.ExpectedSha256)
	})
	return answer(&runtimev1.DeleteFileResponse{}, err)
}
