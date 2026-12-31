package wire

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/durationpb"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
)

const workspace = "wsp_01jz4z0000e00800000000000a"

func full() domain.RunSpec {
	limit := func(v uint64) *domain.Limit { return &domain.Limit{Value: v, Required: v%2 == 1} }
	return domain.RunSpec{
		WorkspaceID: workspace, Trust: domain.Untrusted, RequiredIsolation: domain.VM,
		Command: domain.Command{Argv: []string{"a", "b"}, WorkingDirectory: "x/y", Environment: map[string]string{"A": "1"}},
		Limits: domain.Limits{
			CPUMillis: limit(1), MemoryBytes: limit(2), PIDs: limit(3), DiskBytes: limit(4), OpenFiles: limit(5), OutputBytes: limit(6), WallTimeoutMS: limit(7),
		},
		Profile: &domain.ProfileRef{ProfileID: "small", CatalogueVersion: "1"},
	}
}

// Every field survives, so the hash that a worker computes is the one that was decided about.
func TestRunSpecRoundTrip(t *testing.T) {
	for _, s := range []domain.RunSpec{full(), {WorkspaceID: workspace, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone,
		Command: domain.Command{Argv: []string{"a"}}},
		{WorkspaceID: workspace, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone,
			Command: domain.Command{Mode: domain.ByShell, Shell: "/bin/sh", Script: "true", Input: domain.NewInput([]byte("x"))}}} {
		back, err := FromRunSpec(RunSpec(s))
		if err != nil || !reflect.DeepEqual(back, s) {
			t.Errorf("%+v became %+v, %v", s, back, err)
		}
	}
}

// Each value of the domain has its number and comes back. A new one that the contract lacks fails here.
func TestEnums(t *testing.T) {
	check := func(name string, back string) {
		if back != name {
			t.Errorf("%q became %q", name, back)
		}
	}
	for _, r := range statemachine.Run.Rules() {
		check(string(r.To), Name[string]("RUN_STATE", Enum[runtimev1.RunState](runtimev1.RunState_value, "RUN_STATE", r.To)))
	}
	for _, r := range statemachine.Attempt.Rules() {
		check(string(r.To), Name[string]("ATTEMPT_STATE", Enum[runtimev1.AttemptState](runtimev1.AttemptState_value, "ATTEMPT_STATE", r.To)))
	}
	for _, r := range statemachine.Workspace.Rules() {
		check(string(r.To), Name[string]("WORKSPACE_STATE", Enum[runtimev1.WorkspaceState](runtimev1.WorkspaceState_value, "WORKSPACE_STATE", r.To)))
	}
	for _, r := range []domain.Result{domain.Succeeded, domain.Failed, domain.Cancelled, domain.TimedOut, domain.Killed} {
		check(string(r), Name[string]("RUN_RESULT", Enum[runtimev1.RunResult](runtimev1.RunResult_value, "RUN_RESULT", r)))
	}
	for _, k := range []domain.Kind{domain.Local, domain.Docker, domain.RemoteVM, domain.ManagedSandbox, domain.Fake} {
		check(string(k), Name[string]("BACKEND_KIND", Enum[runtimev1.BackendKind](runtimev1.BackendKind_value, "BACKEND_KIND", k)))
	}
	for _, p := range []domain.Phase{domain.PhaseUnknown, domain.PhasePrepared, domain.PhaseRunning, domain.PhaseFinished, domain.PhaseNotStarted, domain.PhaseIndeterminate} {
		if s := (domain.AttemptStatus{Phase: p}); FromStatus(Status(s)) != s {
			t.Errorf("phase %s", p)
		}
	}
	if Name[string]("TRUST", runtimev1.Trust(99)) != "" || Name[string]("TRUST", runtimev1.Trust(0)) != "" {
		t.Error("an unknown value has a name")
	}
}

func TestEventsAndReports(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Millisecond)
	hash := domain.Digest(nil)
	details := &domain.ExitDetails{
		CoreDumped: true, UserUS: 1, SystemUS: 2, MaxRSS: 3, EndedAt: now, OutputHeld: true, Unseen: true,
		Stdout: domain.StreamTotals{Produced: 4, Kept: 5, Redacted: 6}, Stderr: domain.StreamTotals{Produced: 7, Kept: 8, Redacted: 9},
	}
	ref := &domain.ArtifactRef{ID: "art", SHA256: "sha256:x", Size: 3, MediaType: "text/plain"}
	for _, e := range []domain.AttemptEvent{
		{Kind: domain.Prepared}, {Kind: domain.ProcessStarted, Process: "p", PID: 7, BootID: "b"},
		{Kind: domain.ProcessStarted, Process: "p", PID: 7, Program: &domain.Program{Path: "/bin/sh", SHA256: &hash, Script: &hash}},
		{Kind: domain.ProcessStarted, Process: "p", PID: 7, Program: &domain.Program{Path: "tool"}},
		{Kind: domain.OutputRecorded, Process: "p", Stream: "stderr", Offset: 1, Length: 3, Truncated: true, Artifact: ref},
		{Kind: domain.ArtifactCreated, Artifact: ref, Artifacts: "process.stdout"}, {Kind: domain.Stopping, Cause: domain.ByTimeout},
		{Kind: domain.ProcessExited, Process: "p", Exit: &domain.Exit{Code: 3, DurationMS: 12, Cause: domain.BySelf}},
		{Kind: domain.ProcessExited, Process: "p", Exit: &domain.Exit{Code: -1, Signal: "SIGKILL", OutputTruncated: true, Cause: domain.ByKill}},
		{Kind: domain.ProcessExited, Process: "p", Exit: &domain.Exit{Cause: domain.BySelf}, Recovered: true},
		{Kind: domain.ProcessExited, Process: "p", Exit: &domain.Exit{Cause: domain.BySelf, Details: details}},
		{Kind: domain.NotStarted, ReasonCode: domain.NotFound}, {Kind: domain.NotStarted, Cancelled: true},
	} {
		e.Source, e.OccurredAt = 4, now
		if back, err := FromEvent(Event(e)); err != nil || !reflect.DeepEqual(back, e) {
			t.Errorf("%+v became %+v, %v", e, back, err)
		}
	}
	started := func(p *runtimev1.Program) *runtimev1.AttemptEvent {
		return &runtimev1.AttemptEvent{OccurredAt: Time(now), Payload: &runtimev1.AttemptEvent_ProcessStarted{ProcessStarted: &runtimev1.ProcessStarted{Program: p}}}
	}
	ended := func(d *runtimev1.ExitDetails) *runtimev1.AttemptEvent {
		exit := Exit(&domain.Exit{Cause: domain.BySelf})
		exit.Details = d
		return &runtimev1.AttemptEvent{OccurredAt: Time(now), Payload: &runtimev1.AttemptEvent_ProcessExited{ProcessExited: &runtimev1.ProcessExited{Exit: exit}}}
	}
	for name, p := range map[string]*runtimev1.AttemptEvent{
		"program without a path":  started(&runtimev1.Program{}),
		"program of a long path":  started(&runtimev1.Program{Path: strings.Repeat("a", 4097)}),
		"program with a bad hash": started(&runtimev1.Program{Path: "a", Sha256: "sha256:ab"}),
		"script with a bad hash":  started(&runtimev1.Program{Path: "a", ScriptSha256: hash[7:]}),
		"details without an end":  ended(&runtimev1.ExitDetails{}),
		"details below nothing":   ended(&runtimev1.ExitDetails{EndedAt: Time(now), Stderr: &runtimev1.StreamTotals{KeptBytes: 1 << 63}}),
		"nothing":                 {OccurredAt: Time(now)}, "no time": {Payload: &runtimev1.AttemptEvent_Prepared{}},
		"exit without outcome": {OccurredAt: Time(now), Payload: &runtimev1.AttemptEvent_ProcessExited{}},
		"stop without cause":   {OccurredAt: Time(now), Payload: &runtimev1.AttemptEvent_Stopping{}},
	} {
		if _, err := FromEvent(p); err == nil {
			t.Errorf("%s is accepted", name)
		}
	}
	report := domain.CapabilityReport{
		SchemaVersion: "1.0", OS: "linux", Kernel: "6.8", MaxConcurrentRuns: 3, GuaranteeStatement: "g", Profiles: []domain.ProfileRef{{ProfileID: "a", CatalogueVersion: "b"}},
		Capabilities: []domain.Capability{{Key: "k", Status: domain.Missing, Enforcement: domain.Advisory, VerifiedAt: &now, EvidenceRef: "e", Note: "n"}},
		Isolation:    domain.Verified[domain.Isolation]{Value: domain.ContainerGVisor, Status: domain.Available, VerifiedAt: &now, EvidenceRef: "i"},
		Tenancy:      domain.Verified[domain.Tenancy]{Value: domain.DedicatedPool, Status: domain.NotVerified, EvidenceRef: "t"},
		Architecture: domain.Verified[string]{Value: "arm64", Status: domain.Available},
	}
	if back := FromReport(Report(report)); !reflect.DeepEqual(back, report) {
		t.Errorf("%+v became %+v", report, back)
	}
	if r := FromReport(nil); r.Validate() == nil || r.Isolation.Status != domain.NotVerified || r.Selectable() {
		t.Errorf("an empty report: %+v", r)
	}
	if h := FromHealth(nil); h.State != domain.Unavailable {
		t.Errorf("an empty health report: %+v", h)
	}
	clean := domain.NewCleanupReport("run", "r")
	clean.CompletedAt = now
	clean.Failed = []domain.CleanupItem{{Kind: "a", Ref: "b", Reason: "c"}}
	if back := FromCleanup(Cleanup(clean)); !reflect.DeepEqual(back, clean) {
		t.Errorf("%+v became %+v", clean, back)
	}
}

func TestRefusedSpecs(t *testing.T) {
	for name, change := range map[string]func(*runtimev1.RunSpec){
		"no command":            func(p *runtimev1.RunSpec) { p.Command = nil },
		"unknown mode":          func(p *runtimev1.RunSpec) { p.Command.Mode = 99 },
		"empty input":           func(p *runtimev1.RunSpec) { p.Command.Input = &runtimev1.CommandInput{} },
		"unknown trust":         func(p *runtimev1.RunSpec) { p.Trust = 9 },
		"unknown isolation":     func(p *runtimev1.RunSpec) { p.RequiredIsolation = 99 },
		"part of a millisecond": func(p *runtimev1.RunSpec) { p.Limits.WallTimeout = durationpb.New(1500 * time.Microsecond) },
		"negative timeout":      func(p *runtimev1.RunSpec) { p.Limits.WallTimeout = durationpb.New(-time.Second) },
		"invalid timeout":       func(p *runtimev1.RunSpec) { p.Limits.WallTimeout = &durationpb.Duration{Seconds: 1 << 60} },
		"missing timeout":       func(p *runtimev1.RunSpec) { p.Limits.WallTimeout = nil },
	} {
		p := RunSpec(full())
		change(p)
		if _, err := FromRunSpec(p); !domain.Is(err, domain.Invalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, err := FromRunSpec(nil); err == nil {
		t.Error("no spec is accepted")
	}
}

func TestUnknownFields(t *testing.T) {
	extra := protowire.AppendVarint(protowire.AppendTag(nil, 900, protowire.VarintType), 1)
	message := func() *runtimev1.CreateRunRequest { return &runtimev1.CreateRunRequest{Spec: RunSpec(full())} }
	if err := Known(message()); err != nil {
		t.Error(err)
	}
	top, nested := message(), message()
	top.ProtoReflect().SetUnknown(extra)
	nested.Spec.Limits.Pids.ProtoReflect().SetUnknown(extra)
	item := &runtimev1.CapabilityReport{Capabilities: []*runtimev1.Capability{{}, {}}}
	item.Capabilities[1].ProtoReflect().SetUnknown(extra)
	for name, m := range map[string]proto.Message{"top": top, "nested": nested, "in a list": item} {
		if !domain.Is(Known(m), domain.Invalid) {
			t.Errorf("%s is not noticed", name)
		}
	}
}

func FuzzRunSpecDecoding(f *testing.F) {
	script := domain.Command{Mode: domain.ByShell, Shell: "/bin/sh", Script: "cat", Input: domain.NewInput([]byte("x"))}
	for _, s := range []domain.RunSpec{full(), {WorkspaceID: workspace, Trust: domain.Trusted, Command: domain.Command{Argv: []string{"a"}}},
		{WorkspaceID: workspace, Trust: domain.Trusted, Command: script}} {
		b, _ := proto.Marshal(RunSpec(s))
		f.Add(b)
	}
	f.Fuzz(func(t *testing.T, b []byte) {
		var p runtimev1.RunSpec
		if proto.Unmarshal(b, &p) != nil {
			return
		}
		s, err := FromRunSpec(&p)
		if err != nil {
			return
		}
		hash, err := s.Hash()
		if err != nil {
			t.Fatalf("a normalized spec has no hash: %v", err)
		}
		canonical, _ := s.Canonical()
		again, err := domain.ParseRunSpec(canonical)
		if err != nil {
			t.Fatalf("the canonical form does not read back: %v", err)
		}
		over, err := FromRunSpec(RunSpec(again))
		if err != nil {
			t.Fatal(err)
		}
		if second, _ := over.Hash(); second != hash {
			t.Fatal("the hash changed on the way")
		}
	})
}
