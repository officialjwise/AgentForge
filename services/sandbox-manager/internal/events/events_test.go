package events

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

const samples = "../../../../packages/contracts/fixtures/runtime/events/samples.v1.json"

var update = flag.Bool("update", false, "write the samples")

// id is always the same for a prefix.
func id(p domain.Prefix) string {
	return domain.FormatID(p, domain.UUID{0x01, 0x9b, 0x50, 0, 0, 0, 0x70, 0, 0x80, 0, 0, 0, 0, 0, 0, byte(p[0])})
}

// The samples are what this code publishes. packages/contracts/test/runtime-contract.test.ts checks
// them against the schemas, so neither side can change alone.
func TestSamples(t *testing.T) {
	at := time.Date(2026, 12, 24, 8, 0, 0, 123e6, time.UTC)
	digest := "sha256:" + string(bytes.Repeat([]byte("ab"), 32))
	run, attempt, process := id(domain.Run), id(domain.Attempt), id(domain.Process)
	ref := domain.ArtifactRef{ID: id(domain.Artifact), SHA256: digest, Size: 12, MediaType: "application/octet-stream"}
	details := &domain.ExitDetails{
		UserUS: 1200, SystemUS: 800, MaxRSS: 4 << 20, EndedAt: at,
		Stdout: domain.StreamTotals{Produced: 20, Kept: 12, Redacted: 1}, Stderr: domain.StreamTotals{Produced: 12, Kept: 12},
	}
	producer := Producer{Service: "runtime-broker", Version: "0.1.0", Instance: "019b5000-0000-7000-8000-000000000000"}
	origin := Origin{Tenant: id(domain.Tenant), Correlation: id(domain.Request), Traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"}
	all := []Data{
		StateChange{Run: run, Attempt: attempt, To: "accepted"},
		StateChange{Run: run, Attempt: attempt, From: Text("running"), To: "exited", Result: Text(domain.Succeeded)},
		StateChange{Run: run, Attempt: attempt, From: Text("accepted"), To: "failed", Reason: Text(domain.BackendUnavailable)},
		Started{Run: run, Attempt: attempt, Process: process, PID: 4242},
		Started{Run: run, Attempt: attempt, Process: process, PID: 4242, Program: &domain.Program{Path: "tools/check", SHA256: &digest}},
		Started{Run: run, Attempt: attempt, Process: process, PID: 4242, Program: &domain.Program{Path: "/bin/sh", Script: &digest}},
		Output{Run: run, Attempt: attempt, Process: process, Stream: "stdout", Length: 12, Artifact: &ref},
		Output{Run: run, Attempt: attempt, Process: process, Stream: "stderr", Offset: 12, Truncated: true},
		Exited{Run: run, Attempt: attempt, Process: process, Exit: NewExit(domain.Exit{DurationMS: 5, Cause: domain.BySelf, Details: details})},
		Exited{Run: run, Attempt: attempt, Process: process, Exit: NewExit(domain.Exit{Code: -1, Signal: "SIGKILL", Cause: domain.ByKill}), Recovered: true},
		Artifact{Run: run, Attempt: attempt, Artifact: ref, Kind: "process.stdout"},
		Cleaned{Cleanup: id(domain.Cleanup), ScopeType: "run", ScopeID: run, Removed: 1},
		Settled{
			Run: run, Attempt: attempt, Decision: id(domain.Decision), Principal: id(domain.User), Statement: string(domain.ProcessEnded),
			Worker: string(domain.OtherRecords),
		},
		Contradicted{Run: run, Attempt: attempt, Statement: string(domain.MachineRestarted)},
		WorkspaceChange{Workspace: id(domain.Workspace), Project: id(domain.Project), Backend: id(domain.Backend), To: "requested"},
		FileChange{Workspace: id(domain.Workspace), Path: "src/main.go", Operation: "edited", Old: &digest, New: &digest, ChangedBy: id(domain.Service)},
	}
	var out struct {
		Envelopes []Envelope                `json:"envelopes"`
		RunEvent  any                       `json:"run_event"`
		Reports   []domain.CapabilityReport `json:"capability_reports"`
	}
	seen := map[Type]bool{}
	for i, d := range all {
		body, err := json.Marshal(d)
		if err != nil {
			t.Fatal(err)
		}
		seen[d.Type()] = true
		e := Seal(producer, origin, Subject{"run", run}, id(domain.Event), int64(i+1), at, d.Type(), body)
		e.PublishedAt = Stamp(at)
		out.Envelopes = append(out.Envelopes, e)
	}
	for _, want := range All {
		if !seen[want] {
			t.Errorf("no sample of %s", want)
		}
	}
	out.RunEvent = map[string]any{
		"tenant_id": origin.Tenant, "run_id": run, "attempt_id": attempt, "seq": 1, "event_id": id(domain.Event), "type": RunStateChanged,
		"occurred_at": Stamp(at), "payload": all[0],
	}
	out.Reports = []domain.CapabilityReport{fake.Report(domain.TrustedLocalNone)}
	now, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	now = append(now, '\n')
	if *update {
		if err := os.WriteFile(samples, now, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if then, err := os.ReadFile(samples); err != nil || !bytes.Equal(then, now) {
		t.Errorf("the samples differ from what this code publishes (%v); if that is meant, run this test with -update", err)
	}
}

func TestExitGoesBothWays(t *testing.T) {
	for _, e := range []domain.Exit{
		{Code: 0, Cause: domain.BySelf}, {Code: 3, DurationMS: 7, OutputTruncated: true, Cause: domain.BySelf},
		{Code: -1, Signal: "SIGTERM", Cause: domain.ByTimeout}, {Cause: domain.BySelf, Details: &domain.ExitDetails{MaxRSS: 1}},
	} {
		if back := NewExit(e).Exit(); back != e {
			t.Errorf("%+v became %+v", e, back)
		}
	}
}
