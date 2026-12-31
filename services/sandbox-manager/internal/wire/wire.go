// Package wire converts between the Protobuf contract and the domain. An enum value has the name of
// the domain value in upper case with the prefix of its type, so one rule converts all of them, and
// what a side does not know becomes empty and is refused by the domain.
package wire

import (
	"errors"
	"strings"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// Enum converts a domain value. An unknown one is 0, which every enum calls UNSPECIFIED.
func Enum[E ~int32, D ~string](values map[string]int32, prefix string, v D) E {
	return E(values[prefix+"_"+strings.ToUpper(string(v))])
}

// Name converts back. UNSPECIFIED and numbers without a name are empty.
func Name[D ~string, E interface {
	protoreflect.Enum
	~int32
}](prefix string, e E) D {
	value := e.Descriptor().Values().ByNumber(protoreflect.EnumNumber(e))
	if value == nil || e == 0 {
		return ""
	}
	return D(strings.ToLower(strings.TrimPrefix(string(value.Name()), prefix+"_")))
}

// Known refuses a message with fields that this build does not know. Ignoring them would run
// something else than what the caller, or a decision, meant.
func Known(m proto.Message) error {
	if !known(m.ProtoReflect()) {
		return domain.Errorf(domain.Invalid, "the request has a field that this version does not know")
	}
	return nil
}

func known(m protoreflect.Message) bool {
	ok := len(m.GetUnknown()) == 0
	m.Range(func(f protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		switch {
		case f.IsMap():
			if f.MapValue().Message() != nil {
				v.Map().Range(func(_ protoreflect.MapKey, v protoreflect.Value) bool {
					ok = ok && known(v.Message())
					return ok
				})
			}
		case f.Message() == nil:
		case f.IsList():
			for i := range v.List().Len() {
				ok = ok && known(v.List().Get(i).Message())
			}
		default:
			ok = ok && known(v.Message())
		}
		return ok
	})
	return ok
}

// Time and FromTime convert times. The zero time is absent.
func Time(t time.Time) *timestamppb.Timestamp {
	if t.IsZero() {
		return nil
	}
	return timestamppb.New(t)
}

func FromTime(t *timestamppb.Timestamp) time.Time {
	if t == nil {
		return time.Time{}
	}
	return t.AsTime()
}

func optional(t *time.Time) *timestamppb.Timestamp {
	if t == nil {
		return nil
	}
	return Time(*t)
}

func fromOptional(t *timestamppb.Timestamp) *time.Time {
	if t == nil {
		return nil
	}
	v := t.AsTime()
	return &v
}

const domainName = "runtime.agentforge"

// Error describes a refusal. The cause of an error stays here: only the log has it.
func Error(err error) *runtimev1.RuntimeErrorDetail {
	if err == nil {
		return nil
	}
	detail := &runtimev1.RuntimeErrorDetail{Reason: string(domain.CodeOf(err)), Domain: domainName}
	detail.Metadata = map[string]string{"message": Message(err)}
	return detail
}

// Message is the part of an error that a caller may read.
func Message(err error) string {
	var e *domain.Error
	if errors.As(err, &e) {
		return e.Message
	}
	return "an internal error"
}

// FromError makes the refusal again.
func FromError(d *runtimev1.RuntimeErrorDetail) error {
	if d == nil {
		return nil
	}
	code := domain.Code(d.Reason)
	if code == "" {
		code = domain.Internal
	}
	return &domain.Error{Code: code, Message: d.Metadata["message"]}
}

// ---- Run specs -----------------------------------------------------------------------------------

// RunSpec converts a spec for a worker.
func RunSpec(s domain.RunSpec) *runtimev1.RunSpec {
	limit := func(l *domain.Limit) *runtimev1.ResourceLimits_Limit {
		if l == nil {
			return nil
		}
		return &runtimev1.ResourceLimits_Limit{Value: l.Value, Required: l.Required}
	}
	out := &runtimev1.RunSpec{
		WorkspaceId: s.WorkspaceID,
		Trust:       Enum[runtimev1.Trust](runtimev1.Trust_value, "TRUST", s.Trust),
		Command: &runtimev1.Command{
			Argv: s.Command.Argv, WorkingDirectory: s.Command.WorkingDirectory, Environment: s.Command.Environment,
		},
		Limits: &runtimev1.ResourceLimits{
			CpuMillis: limit(s.Limits.CPUMillis), MemoryBytes: limit(s.Limits.MemoryBytes), Pids: limit(s.Limits.PIDs),
			DiskBytes: limit(s.Limits.DiskBytes), OpenFiles: limit(s.Limits.OpenFiles), OutputBytes: limit(s.Limits.OutputBytes),
		},
		RequiredIsolation: Enum[runtimev1.IsolationLevel](runtimev1.IsolationLevel_value, "ISOLATION_LEVEL", s.RequiredIsolation),
	}
	if t := s.Limits.WallTimeoutMS; t != nil {
		out.Limits.WallTimeout = durationpb.New(time.Duration(t.Value) * time.Millisecond)
		out.Limits.WallTimeoutRequired = t.Required
	}
	if s.Profile != nil {
		out.Profile = &runtimev1.ComputeProfileRef{ProfileId: s.Profile.ProfileID, CatalogueVersion: s.Profile.CatalogueVersion}
	}
	if s.Command.Mode == domain.ByShell {
		out.Command.Mode, out.Command.Shell, out.Command.Script = runtimev1.CommandMode_COMMAND_MODE_SHELL, s.Command.Shell, s.Command.Script
	}
	if i := s.Command.Input; i != nil {
		out.Command.Input = &runtimev1.CommandInput{Sha256: i.SHA256, SizeBytes: i.Size}
	}
	return out
}

// FromRunSpec reads and normalizes a spec.
func FromRunSpec(p *runtimev1.RunSpec) (domain.RunSpec, error) {
	if p == nil || p.Command == nil {
		return domain.RunSpec{}, domain.Errorf(domain.Invalid, "a run needs a spec with a command")
	}
	limit := func(l *runtimev1.ResourceLimits_Limit) *domain.Limit {
		if l == nil {
			return nil
		}
		return &domain.Limit{Value: l.Value, Required: l.Required}
	}
	l := p.GetLimits()
	s := domain.RunSpec{
		WorkspaceID: p.WorkspaceId, Trust: Name[domain.Trust]("TRUST", p.Trust),
		Command: domain.Command{
			Argv: p.Command.Argv, WorkingDirectory: p.Command.WorkingDirectory, Environment: p.Command.Environment,
			Mode:  Name[domain.StartMode]("COMMAND_MODE", p.Command.Mode),
			Shell: p.Command.Shell, Script: p.Command.Script,
		},
		Limits: domain.Limits{
			CPUMillis: limit(l.GetCpuMillis()), MemoryBytes: limit(l.GetMemoryBytes()), PIDs: limit(l.GetPids()),
			DiskBytes: limit(l.GetDiskBytes()), OpenFiles: limit(l.GetOpenFiles()), OutputBytes: limit(l.GetOutputBytes()),
		},
		RequiredIsolation: Name[domain.Isolation]("ISOLATION_LEVEL", p.RequiredIsolation),
	}
	if p.Command.Mode != 0 && s.Command.Mode == "" {
		return s, domain.Errorf(domain.Invalid, "unknown mode of a command")
	}
	if i := p.Command.Input; i != nil {
		s.Command.Input = &domain.Input{SHA256: i.Sha256, Size: i.SizeBytes}
	}
	if p.RequiredIsolation != 0 && s.RequiredIsolation == "" {
		return s, domain.Errorf(domain.Invalid, "unknown isolation level")
	}
	if t := l.GetWallTimeout(); t != nil {
		d := t.AsDuration()
		if !t.IsValid() || d <= 0 || d%time.Millisecond != 0 {
			return s, domain.Errorf(domain.Invalid, "wall_timeout is a positive number of whole milliseconds")
		}
		s.Limits.WallTimeoutMS = &domain.Limit{Value: uint64(d / time.Millisecond), Required: l.WallTimeoutRequired}
	} else if l.GetWallTimeoutRequired() {
		return s, domain.Errorf(domain.Invalid, "wall_timeout is required but missing")
	}
	if p.Profile != nil {
		s.Profile = &domain.ProfileRef{ProfileID: p.Profile.ProfileId, CatalogueVersion: p.Profile.CatalogueVersion}
	}
	return s.Normalize()
}

// ---- Backends ------------------------------------------------------------------------------------

func Report(r domain.CapabilityReport) *runtimev1.CapabilityReport {
	status := func(s domain.Status) runtimev1.VerificationStatus {
		return Enum[runtimev1.VerificationStatus](runtimev1.VerificationStatus_value, "VERIFICATION_STATUS", s)
	}
	out := &runtimev1.CapabilityReport{
		IsolationLevel: &runtimev1.VerifiedIsolation{
			Value:  Enum[runtimev1.IsolationLevel](runtimev1.IsolationLevel_value, "ISOLATION_LEVEL", r.Isolation.Value),
			Status: status(r.Isolation.Status), VerifiedAt: optional(r.Isolation.VerifiedAt), EvidenceRef: r.Isolation.EvidenceRef,
		},
		Tenancy: &runtimev1.VerifiedTenancy{
			Value:  Enum[runtimev1.Tenancy](runtimev1.Tenancy_value, "TENANCY", r.Tenancy.Value),
			Status: status(r.Tenancy.Status), VerifiedAt: optional(r.Tenancy.VerifiedAt), EvidenceRef: r.Tenancy.EvidenceRef,
		},
		Architecture: &runtimev1.VerifiedArchitecture{
			Value: r.Architecture.Value, Status: status(r.Architecture.Status),
			VerifiedAt: optional(r.Architecture.VerifiedAt), EvidenceRef: r.Architecture.EvidenceRef,
		},
		Os: r.OS, Kernel: r.Kernel, MaxConcurrentRuns: uint32(r.MaxConcurrentRuns), GuaranteeStatement: r.GuaranteeStatement,
	}
	for _, c := range r.Capabilities {
		out.Capabilities = append(out.Capabilities, &runtimev1.Capability{
			Key: c.Key, Status: status(c.Status), VerifiedAt: optional(c.VerifiedAt), EvidenceRef: c.EvidenceRef, Note: c.Note,
			Enforcement: Enum[runtimev1.Enforcement](runtimev1.Enforcement_value, "ENFORCEMENT", c.Enforcement),
		})
	}
	for _, p := range r.Profiles {
		out.Profiles = append(out.Profiles, &runtimev1.ComputeProfileRef{ProfileId: p.ProfileID, CatalogueVersion: p.CatalogueVersion})
	}
	return out
}

// FromReport reads a report. A status that is missing or unknown means not verified (04a section 9).
func FromReport(p *runtimev1.CapabilityReport) domain.CapabilityReport {
	status := func(s runtimev1.VerificationStatus) domain.Status {
		if name := Name[domain.Status]("VERIFICATION_STATUS", s); name != "" {
			return name
		}
		return domain.NotVerified
	}
	i, t, a := p.GetIsolationLevel(), p.GetTenancy(), p.GetArchitecture()
	r := domain.CapabilityReport{
		SchemaVersion: "1.0", OS: p.GetOs(), Kernel: p.GetKernel(), MaxConcurrentRuns: int(p.GetMaxConcurrentRuns()),
		GuaranteeStatement: p.GetGuaranteeStatement(), Capabilities: []domain.Capability{}, Profiles: []domain.ProfileRef{},
		Isolation: domain.Verified[domain.Isolation]{
			Value: Name[domain.Isolation]("ISOLATION_LEVEL", i.GetValue()), Status: status(i.GetStatus()),
			VerifiedAt: fromOptional(i.GetVerifiedAt()), EvidenceRef: i.GetEvidenceRef(),
		},
		Tenancy: domain.Verified[domain.Tenancy]{
			Value: Name[domain.Tenancy]("TENANCY", t.GetValue()), Status: status(t.GetStatus()),
			VerifiedAt: fromOptional(t.GetVerifiedAt()), EvidenceRef: t.GetEvidenceRef(),
		},
		Architecture: domain.Verified[string]{
			Value: a.GetValue(), Status: status(a.GetStatus()), VerifiedAt: fromOptional(a.GetVerifiedAt()), EvidenceRef: a.GetEvidenceRef(),
		},
	}
	for _, c := range p.GetCapabilities() {
		enforcement := Name[domain.Enforcement]("ENFORCEMENT", c.Enforcement)
		if enforcement == "" {
			enforcement = domain.NotEnforced
		}
		r.Capabilities = append(r.Capabilities, domain.Capability{
			Key: c.Key, Status: status(c.Status), Enforcement: enforcement, VerifiedAt: fromOptional(c.VerifiedAt),
			EvidenceRef: c.EvidenceRef, Note: c.Note,
		})
	}
	for _, p := range p.GetProfiles() {
		r.Profiles = append(r.Profiles, domain.ProfileRef{ProfileID: p.ProfileId, CatalogueVersion: p.CatalogueVersion})
	}
	return r
}

func Health(h domain.Health) *runtimev1.HealthReport {
	return &runtimev1.HealthReport{
		State:       Enum[runtimev1.HealthState](runtimev1.HealthState_value, "HEALTH_STATE", h.State),
		ReasonCodes: h.ReasonCodes, LastHeartbeatAt: Time(h.LastHeartbeat),
	}
}

// FromHealth reads a report. A state that is missing or unknown means unavailable.
func FromHealth(p *runtimev1.HealthReport) domain.Health {
	h := domain.Health{
		State: Name[domain.HealthState]("HEALTH_STATE", p.GetState()), ReasonCodes: p.GetReasonCodes(),
		LastHeartbeat: FromTime(p.GetLastHeartbeatAt()),
	}
	if h.State == "" {
		h.State = domain.Unavailable
	}
	if h.ReasonCodes == nil {
		h.ReasonCodes = []string{}
	}
	return h
}

func Cleanup(r domain.CleanupReport) *runtimev1.CleanupReport {
	items := func(in []domain.CleanupItem) (out []*runtimev1.CleanupReport_Item) {
		for _, i := range in {
			out = append(out, &runtimev1.CleanupReport_Item{Kind: i.Kind, Ref: i.Ref, Reason: i.Reason})
		}
		return out
	}
	return &runtimev1.CleanupReport{
		CleanupId: r.ID, ScopeType: r.ScopeType, ScopeId: r.ScopeID, CompletedAt: Time(r.CompletedAt),
		Removed: items(r.Removed), Retained: items(r.Retained), Failed: items(r.Failed),
	}
}

func FromCleanup(p *runtimev1.CleanupReport) domain.CleanupReport {
	items := func(in []*runtimev1.CleanupReport_Item) []domain.CleanupItem {
		out := []domain.CleanupItem{}
		for _, i := range in {
			out = append(out, domain.CleanupItem{Kind: i.Kind, Ref: i.Ref, Reason: i.Reason})
		}
		return out
	}
	return domain.CleanupReport{
		ID: p.GetCleanupId(), ScopeType: p.GetScopeType(), ScopeID: p.GetScopeId(), CompletedAt: FromTime(p.GetCompletedAt()),
		Removed: items(p.GetRemoved()), Retained: items(p.GetRetained()), Failed: items(p.GetFailed()),
	}
}

// ---- Attempts ------------------------------------------------------------------------------------

func Status(s domain.AttemptStatus) *runtimev1.AttemptStatus {
	return &runtimev1.AttemptStatus{
		RunId: s.Run, AttemptId: s.Attempt, LastSourceSeq: s.LastSource,
		Phase: Enum[runtimev1.AttemptPhase](runtimev1.AttemptPhase_value, "ATTEMPT_PHASE", s.Phase),
	}
}

func FromStatus(p *runtimev1.AttemptStatus) domain.AttemptStatus {
	return domain.AttemptStatus{
		Run: p.GetRunId(), Attempt: p.GetAttemptId(), LastSource: p.GetLastSourceSeq(),
		Phase: Name[domain.Phase]("ATTEMPT_PHASE", p.GetPhase()),
	}
}

func Artifact(r *domain.ArtifactRef) *runtimev1.ArtifactRef {
	if r == nil {
		return nil
	}
	return &runtimev1.ArtifactRef{ArtifactId: r.ID, Sha256: r.SHA256, SizeBytes: r.Size, MediaType: r.MediaType}
}

func FromArtifact(p *runtimev1.ArtifactRef) *domain.ArtifactRef {
	if p == nil {
		return nil
	}
	return &domain.ArtifactRef{ID: p.ArtifactId, SHA256: p.Sha256, Size: p.SizeBytes, MediaType: p.MediaType}
}

func Exit(e *domain.Exit) *runtimev1.ExitStatus {
	if e == nil {
		return nil
	}
	out := &runtimev1.ExitStatus{
		Duration: durationpb.New(time.Duration(e.DurationMS) * time.Millisecond), OutputTruncated: e.OutputTruncated,
		Cause: Enum[runtimev1.StopCause](runtimev1.StopCause_value, "STOP_CAUSE", e.Cause),
	}
	if e.Signal != "" {
		out.Outcome = &runtimev1.ExitStatus_Signal{Signal: e.Signal}
	} else {
		out.Outcome = &runtimev1.ExitStatus_ExitCode{ExitCode: int32(e.Code)}
	}
	if d := e.Details; d != nil {
		totals := func(s domain.StreamTotals) *runtimev1.StreamTotals {
			return &runtimev1.StreamTotals{ProducedBytes: uint64(s.Produced), KeptBytes: uint64(s.Kept), Redactions: uint64(s.Redacted)}
		}
		out.Details = &runtimev1.ExitDetails{
			CoreDumped: d.CoreDumped, MaxRssBytes: uint64(d.MaxRSS), EndedAt: Time(d.EndedAt), OutputHeld: d.OutputHeld,
			UserCpu:   durationpb.New(time.Duration(d.UserUS) * time.Microsecond),
			SystemCpu: durationpb.New(time.Duration(d.SystemUS) * time.Microsecond),
			Stdout:    totals(d.Stdout), Stderr: totals(d.Stderr), DescendantsUnseen: d.Unseen,
		}
	}
	return out
}

func fromExit(p *runtimev1.ExitStatus) *domain.Exit {
	e := &domain.Exit{
		DurationMS: p.GetDuration().AsDuration().Milliseconds(), OutputTruncated: p.GetOutputTruncated(),
		Cause: Name[domain.StopCause]("STOP_CAUSE", p.GetCause()), Signal: p.GetSignal(), Code: int(p.GetExitCode()),
	}
	if e.Signal != "" {
		e.Code = -1
	}
	if d := p.GetDetails(); d != nil {
		totals := func(s *runtimev1.StreamTotals) domain.StreamTotals {
			return domain.StreamTotals{Produced: int64(s.GetProducedBytes()), Kept: int64(s.GetKeptBytes()), Redacted: int64(s.GetRedactions())}
		}
		e.Details = &domain.ExitDetails{
			CoreDumped: d.CoreDumped, UserUS: d.UserCpu.AsDuration().Microseconds(), SystemUS: d.SystemCpu.AsDuration().Microseconds(),
			MaxRSS: int64(d.MaxRssBytes), EndedAt: FromTime(d.EndedAt), Stdout: totals(d.Stdout), Stderr: totals(d.Stderr),
			OutputHeld: d.OutputHeld, Unseen: d.DescendantsUnseen,
		}
	}
	return e
}

func Started(e domain.AttemptEvent) *runtimev1.ProcessStarted {
	out := &runtimev1.ProcessStarted{ProcessId: e.Process, OsPid: e.PID, BootId: e.BootID}
	if p := e.Program; p != nil {
		out.Program = &runtimev1.Program{Path: p.Path}
		if p.SHA256 != nil {
			out.Program.Sha256 = *p.SHA256
		}
		if p.Script != nil {
			out.Program.ScriptSha256 = *p.Script
		}
	}
	return out
}

func fromProgram(p *runtimev1.Program) *domain.Program {
	if p == nil {
		return nil
	}
	out := &domain.Program{Path: p.Path}
	if p.Sha256 != "" {
		out.SHA256 = &p.Sha256
	}
	if p.ScriptSha256 != "" {
		out.Script = &p.ScriptSha256
	}
	return out
}

func Output(e domain.AttemptEvent) *runtimev1.OutputRecorded {
	return &runtimev1.OutputRecorded{
		ProcessId: e.Process, ByteOffset: e.Offset, ByteLength: e.Length, Artifact: Artifact(e.Artifact), Truncated: e.Truncated,
		Stream: Enum[runtimev1.OutputRecorded_Stream](runtimev1.OutputRecorded_Stream_value, "STREAM", e.Stream),
	}
}

// Event converts an event of an adapter for the worker stream.
func Event(e domain.AttemptEvent) *runtimev1.AttemptEvent {
	out := &runtimev1.AttemptEvent{SourceSeq: e.Source, OccurredAt: Time(e.OccurredAt), Recovered: e.Recovered}
	switch e.Kind {
	case domain.Prepared:
		out.Payload = &runtimev1.AttemptEvent_Prepared{Prepared: &runtimev1.AttemptPrepared{}}
	case domain.ProcessStarted:
		out.Payload = &runtimev1.AttemptEvent_ProcessStarted{ProcessStarted: Started(e)}
	case domain.OutputRecorded:
		out.Payload = &runtimev1.AttemptEvent_OutputRecorded{OutputRecorded: Output(e)}
	case domain.ArtifactCreated:
		out.Payload = &runtimev1.AttemptEvent_ArtifactCreated{
			ArtifactCreated: &runtimev1.ArtifactCreated{Artifact: Artifact(e.Artifact), Kind: e.Artifacts},
		}
	case domain.Stopping:
		out.Payload = &runtimev1.AttemptEvent_Stopping{Stopping: &runtimev1.AttemptStopping{
			Cause: Enum[runtimev1.StopCause](runtimev1.StopCause_value, "STOP_CAUSE", e.Cause),
		}}
	case domain.ProcessExited:
		out.Payload = &runtimev1.AttemptEvent_ProcessExited{ProcessExited: &runtimev1.ProcessExited{ProcessId: e.Process, Exit: Exit(e.Exit)}}
	case domain.NotStarted:
		out.Payload = &runtimev1.AttemptEvent_NotStarted{
			NotStarted: &runtimev1.AttemptNotStarted{ReasonCode: string(e.ReasonCode), Cancelled: e.Cancelled},
		}
	}
	return out
}

// FromEvent reads an event. One without a payload that this build knows is an error: it might have
// been the end of the process.
func FromEvent(p *runtimev1.AttemptEvent) (domain.AttemptEvent, error) {
	e := domain.AttemptEvent{Source: p.GetSourceSeq(), OccurredAt: FromTime(p.GetOccurredAt()), Recovered: p.GetRecovered()}
	bad := func(what string) (domain.AttemptEvent, error) {
		return e, domain.Errorf(domain.Invalid, "an event of an attempt has no valid %s", what)
	}
	if e.OccurredAt.IsZero() {
		return bad("time")
	}
	switch v := p.Payload.(type) {
	case *runtimev1.AttemptEvent_Prepared:
		e.Kind = domain.Prepared
	case *runtimev1.AttemptEvent_ProcessStarted:
		s := v.ProcessStarted
		e.Kind, e.Process, e.PID, e.BootID = domain.ProcessStarted, s.GetProcessId(), s.GetOsPid(), s.GetBootId()
		if e.Program = fromProgram(s.GetProgram()); e.Program != nil && !e.Program.Valid() {
			return bad("program")
		}
	case *runtimev1.AttemptEvent_OutputRecorded:
		o := v.OutputRecorded
		e.Kind, e.Process, e.Stream = domain.OutputRecorded, o.GetProcessId(), Name[string]("STREAM", o.GetStream())
		e.Offset, e.Length, e.Artifact, e.Truncated = o.GetByteOffset(), o.GetByteLength(), FromArtifact(o.GetArtifact()), o.GetTruncated()
		if e.Stream == "" {
			return bad("stream")
		}
	case *runtimev1.AttemptEvent_ArtifactCreated:
		e.Kind, e.Artifact, e.Artifacts = domain.ArtifactCreated, FromArtifact(v.ArtifactCreated.GetArtifact()), v.ArtifactCreated.GetKind()
		if e.Artifact == nil {
			return bad("artifact")
		}
	case *runtimev1.AttemptEvent_Stopping:
		e.Kind, e.Cause = domain.Stopping, Name[domain.StopCause]("STOP_CAUSE", v.Stopping.GetCause())
		if e.Cause == "" {
			return bad("cause")
		}
	case *runtimev1.AttemptEvent_ProcessExited:
		e.Kind, e.Process, e.Exit = domain.ProcessExited, v.ProcessExited.GetProcessId(), fromExit(v.ProcessExited.GetExit())
		if v.ProcessExited.GetExit().GetOutcome() == nil || e.Exit.Cause == "" || e.Exit.Details != nil && !e.Exit.Details.Valid() {
			return bad("exit")
		}
	case *runtimev1.AttemptEvent_NotStarted:
		e.Kind, e.ReasonCode, e.Cancelled = domain.NotStarted, domain.Code(v.NotStarted.GetReasonCode()), v.NotStarted.GetCancelled()
	default:
		return bad("payload")
	}
	return e, nil
}

// ---- Files ---------------------------------------------------------------------------------------

func Info(i workspacefs.Info) *runtimev1.FileInfo {
	return &runtimev1.FileInfo{
		Path: i.Path, Type: Enum[runtimev1.EntryType](runtimev1.EntryType_value, "ENTRY_TYPE", i.Type), SizeBytes: uint64(i.Size),
		Sha256: i.SHA256, ModifiedAt: Time(i.ModifiedAt), SymlinkTarget: i.Target, LinkCount: uint32(i.Links),
	}
}

func FromInfo(p *runtimev1.FileInfo) workspacefs.Info {
	return workspacefs.Info{
		Path: p.GetPath(), Type: Name[workspacefs.Type]("ENTRY_TYPE", p.GetType()), Size: int64(p.GetSizeBytes()),
		SHA256: p.GetSha256(), ModifiedAt: FromTime(p.GetModifiedAt()), Target: p.GetSymlinkTarget(), Links: int(p.GetLinkCount()),
	}
}
