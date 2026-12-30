package attemptlog

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

func open(t *testing.T, dir string) *Log {
	t.Helper()
	l, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	return l
}

func request(run string, token uint64) domain.StartRequest {
	return domain.StartRequest{Run: run, Attempt: domain.NewID(domain.Attempt), Token: token, SpecHash: "h"}
}

func begin(t *testing.T, l *Log, req domain.StartRequest) {
	t.Helper()
	if _, fresh, err := l.Begin(req, 10); err != nil || !fresh {
		t.Fatalf("begin: fresh %v, %v", fresh, err)
	}
}

func add(t *testing.T, l *Log, req domain.StartRequest, kind domain.EventKind) {
	t.Helper()
	if _, err := l.Append(req.Attempt, domain.AttemptEvent{Kind: kind, Exit: &domain.Exit{Cause: domain.BySelf}}); err != nil {
		t.Fatal(err)
	}
}

// What a worker says about each attempt after a crash (ADR-0051 decision 8).
func TestAfterACrash(t *testing.T) {
	dir := t.TempDir()
	l := open(t, dir)
	accepted, intended, running, finished := request("a", 1), request("b", 1), request("c", 1), request("d", 1)
	for _, r := range []domain.StartRequest{accepted, intended, running, finished} {
		begin(t, l, r)
		add(t, l, r, domain.Prepared)
		if r.Run != "a" {
			if err := l.Intend(r.Attempt); err != nil {
				t.Fatal(err)
			}
		}
	}
	add(t, l, running, domain.ProcessStarted)
	add(t, l, finished, domain.ProcessStarted)
	add(t, l, finished, domain.ProcessExited)
	if err := l.AddWorkspace(domain.WorkspaceSpec{ID: "w"}); err != nil {
		t.Fatal(err)
	}
	id := l.ID()
	if _, err := Open(dir); err == nil {
		t.Fatal("two workers share a journal")
	}
	l.Close()

	for range 2 { // The second round reads the compacted file.
		l = open(t, dir)
		if l.ID() != id {
			t.Error("the journal has another identity")
		}
		for r, want := range map[*domain.StartRequest]domain.AttemptStatus{
			&accepted: {Phase: domain.PhaseNotStarted, LastSource: 2}, &intended: {Phase: domain.PhaseIndeterminate, LastSource: 1},
			&running: {Phase: domain.PhaseIndeterminate, LastSource: 2}, &finished: {Phase: domain.PhaseFinished, LastSource: 3},
		} {
			if got := l.Status(r.Run, r.Attempt); got.Phase != want.Phase || got.LastSource != want.LastSource {
				t.Errorf("run %s: %+v", r.Run, got)
			}
			events, err := l.Events(t.Context(), r.Run, r.Attempt, 2)
			if err != nil {
				t.Fatal(err)
			}
			n := uint64(1)
			for e := range events { // It ends, since nothing can follow.
				if n++; e.Source != n {
					t.Errorf("event %d, expected %d", e.Source, n)
				}
			}
			if n != want.LastSource {
				t.Errorf("run %s: events up to %d", r.Run, n)
			}
		}
		if _, ok := l.Workspace("w"); !ok {
			t.Error("the workspace is forgotten")
		}
		l.Close()
	}
}

func TestDamage(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "journal.jsonl")
	l := open(t, dir)
	r := request("a", 1)
	begin(t, l, r)
	add(t, l, r, domain.Prepared)
	l.Close()
	whole, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	write := func(s string) {
		if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(strings.TrimSuffix(string(whole), "}\n"))
	l = open(t, dir)
	if s := l.Status("a", r.Attempt); s.Phase != domain.PhaseNotStarted || s.LastSource != 1 {
		t.Errorf("a line that was cut off counts: %+v", s)
	}
	l.Close()
	lines := strings.SplitAfter(string(whole), "\n")
	for name, content := range map[string]string{
		"a hole":       lines[0] + lines[2],
		"not JSON":     lines[0] + "{\n" + lines[1],
		"twice":        lines[0] + lines[1] + lines[1],
		"unknown type": lines[0] + "{\"type\":\"other\"}\n",
	} {
		write(content)
		if l, err := Open(dir); err == nil {
			l.Close()
			t.Errorf("%s is accepted", name)
		}
	}
}

func TestTokens(t *testing.T) {
	l := open(t, t.TempDir())
	first := request("a", 5)
	begin(t, l, first)
	if _, fresh, err := l.Begin(first, 10); fresh || err != nil {
		t.Errorf("the same attempt again: %v %v", fresh, err)
	}
	other := first
	other.SpecHash = "other"
	if _, _, err := l.Begin(other, 10); !domain.Is(err, domain.Conflict) {
		t.Errorf("another spec: %v", err)
	}
	if _, _, err := l.Begin(request("a", 6), 10); !domain.Is(err, domain.Conflict) {
		t.Errorf("a second active attempt: %v", err)
	}
	if _, _, err := l.Begin(request("b", 1), 1); !domain.Is(err, domain.BackendUnavailable) {
		t.Errorf("above the limit: %v", err)
	}
	add(t, l, first, domain.NotStarted)
	if _, err := l.Append(first.Attempt, domain.AttemptEvent{Kind: domain.Prepared}); !domain.Is(err, domain.InvalidTransition) {
		t.Errorf("an event after the last one: %v", err)
	}
	second := request("a", 6)
	begin(t, l, second)
	if err := l.Check("a", first.Attempt, 5); !domain.Is(err, domain.AttemptSuperseded) {
		t.Errorf("an old token: %v", err)
	}
	if err := l.Check("a", second.Attempt, 6); err != nil {
		t.Error(err)
	}
	add(t, l, second, domain.NotStarted)
	if err := l.Forget("a"); err != nil {
		t.Fatal(err)
	}
	for _, r := range []domain.StartRequest{first, second} {
		if _, _, err := l.Begin(r, 10); !domain.Is(err, domain.AttemptSuperseded) {
			t.Errorf("a forgotten attempt starts again: %v", err)
		}
	}
}

// Which process it was is known after a crash, also from the compacted file.
func TestPlacedAfterACrash(t *testing.T) {
	dir := t.TempDir()
	l := open(t, dir)
	req, child := request("a", 1), domain.Child{PID: 7, Start: "1.5", Session: 6, Boot: "b"}
	begin(t, l, req)
	if err := errors.Join(l.Intend(req.Attempt), l.Place(req.Attempt, child)); err != nil {
		t.Fatal(err)
	}
	if err := l.Place("att_other", child); !domain.Is(err, domain.NotFound) {
		t.Errorf("an attempt that nobody knows: %v", err)
	}
	for range 2 {
		l.Close()
		l = open(t, dir)
		all := l.Attempts(func(a Attempt) bool { return a.ID == req.Attempt })
		if len(all) != 1 || all[0].Child == nil || *all[0].Child != child || all[0].Phase() != domain.PhaseIndeterminate {
			t.Fatalf("%+v", all)
		}
	}
	l.Close()
	if err := l.Place(req.Attempt, child); err == nil {
		t.Error("a process was placed although nobody can write it down")
	}
}

// Whoever follows an attempt that is lost is not left waiting, and nothing is added to it afterwards.
func TestLose(t *testing.T) {
	l := open(t, t.TempDir())
	req, other := request("a", 1), request("b", 1)
	begin(t, l, req)
	begin(t, l, other)
	add(t, l, req, domain.Prepared)
	if err := l.Intend(req.Attempt); err != nil {
		t.Fatal(err)
	}
	events, err := l.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	<-events
	l.Lose(req.Attempt)
	if e, more := <-events; more {
		t.Errorf("%+v", e)
	}
	if s := l.Status(req.Run, req.Attempt); s.Phase != domain.PhaseIndeterminate || s.LastSource != 1 {
		t.Errorf("%+v", s)
	}
	if _, err := l.Append(req.Attempt, domain.AttemptEvent{Kind: domain.NotStarted}); !domain.Is(err, domain.InvalidTransition) {
		t.Errorf("a result of an attempt that nobody can observe: %v", err)
	}
	add(t, l, other, domain.Prepared)
}
