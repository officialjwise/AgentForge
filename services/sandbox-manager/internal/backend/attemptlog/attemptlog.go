// Package attemptlog is the journal of a worker: which attempts it was given, what happened to them,
// and which workspaces it made. Every record is on disk before anybody hears of it, so that a worker
// that crashed can say afterwards what it knows, and does not guess the rest.
package attemptlog

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// record is one line. Exactly one of the fields after the first group is meant, by Type.
type record struct {
	Type    string `json:"type"`
	Run     string `json:"run,omitempty"`
	Attempt string `json:"attempt,omitempty"`

	Journal   string                `json:"journal,omitempty"`   // journal: the identity of this file.
	Token     uint64                `json:"token,omitempty"`     // begin and run: the highest one seen.
	Tenant    string                `json:"tenant,omitempty"`    // begin
	Workspace string                `json:"workspace,omitempty"` // begin
	SpecHash  string                `json:"spec_hash,omitempty"` // begin
	Event     *domain.AttemptEvent  `json:"event,omitempty"`     // event
	Child     *domain.Child         `json:"child,omitempty"`     // placed
	Spec      *domain.WorkspaceSpec `json:"spec,omitempty"`      // workspace and workspace_gone
}

// Attempt is what the journal holds about an attempt.
type Attempt struct {
	Tenant, Run, ID, Workspace, SpecHash string
	Token                                uint64
	Events                               []domain.AttemptEvent
	// Intended means that a process may have been started, even if no event says so.
	Intended bool
	// Child is the process that was about to become the program. It is written down before anything runs.
	Child *domain.Child
	// orphan marks an attempt that cannot be observed any more: one of an earlier life of the worker, or
	// one that Lose was called for.
	orphan bool
	more   chan struct{} // Closed and replaced with every event.
}

func (a *Attempt) phase() domain.Phase {
	var last domain.EventKind
	if n := len(a.Events); n > 0 {
		last = a.Events[n-1].Kind
	}
	switch {
	case last == domain.ProcessExited:
		return domain.PhaseFinished
	case last == domain.NotStarted:
		return domain.PhaseNotStarted
	case a.orphan && a.Intended:
		return domain.PhaseIndeterminate
	case a.has(domain.ProcessStarted):
		return domain.PhaseRunning
	}
	return domain.PhasePrepared
}

func (a *Attempt) has(kind domain.EventKind) bool {
	return slices.ContainsFunc(a.Events, func(e domain.AttemptEvent) bool { return e.Kind == kind })
}

// over says that no event can follow.
func (a *Attempt) over() bool {
	p := a.phase()
	return p == domain.PhaseFinished || p == domain.PhaseNotStarted || p == domain.PhaseIndeterminate
}

func (a *Attempt) status() domain.AttemptStatus {
	return domain.AttemptStatus{Run: a.Run, Attempt: a.ID, Phase: a.phase(), LastSource: uint64(len(a.Events))}
}

// Log is an open journal. One process has it open at a time.
type Log struct {
	mu         sync.Mutex
	id         string
	file, lock *os.File
	durable    bool
	broken     error
	tokens     map[string]uint64
	attempts   map[string]*Attempt
	workspaces map[string]domain.WorkspaceSpec
	// denied has the attempts that somebody was told are unknown. A restart ends every command that
	// is under way, so it need not be stored.
	denied map[string]bool
}

// Open reads the journal of a folder or starts one. A last line that a crash cut off is dropped,
// since nobody was told of it. Any other damage is an error: a journal with a hole must not answer.
func Open(dir string) (*Log, error) { return start(dir, true) }

// OpenUnsafe does not wait for the disk. It is for backends that run nothing.
func OpenUnsafe(dir string) (*Log, error) { return start(dir, false) }

func start(dir string, durable bool) (*Log, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "journal.jsonl")
	lock, err := os.OpenFile(filepath.Join(dir, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		return nil, fmt.Errorf("another worker uses this state folder: %w", err)
	}
	l := &Log{
		durable: durable,
		id:      domain.FormatID("jnl", domain.NewUUID()), tokens: map[string]uint64{},
		attempts: map[string]*Attempt{}, workspaces: map[string]domain.WorkspaceSpec{},
		denied: map[string]bool{},
	}
	if err := l.load(path); err != nil {
		lock.Close()
		return nil, err
	}
	if err := l.compact(path); err != nil {
		lock.Close()
		return nil, err
	}
	l.lock = lock
	// These were accepted and never came near a process. That is certain, so it is said.
	for _, a := range l.attempts {
		if a.orphan && !a.over() {
			event := domain.AttemptEvent{Kind: domain.NotStarted, ReasonCode: domain.BackendUnavailable}
			if _, err := l.Append(a.ID, event); err != nil {
				l.Close()
				return nil, err
			}
		}
	}
	return l, nil
}

// Close releases the journal. What still runs is not recorded any more.
func (l *Log) Close() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if errors.Is(l.broken, os.ErrClosed) {
		return nil
	}
	l.broken = os.ErrClosed
	return errors.Join(l.file.Close(), l.lock.Close())
}

func (l *Log) load(path string) error {
	content, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if end := bytes.LastIndexByte(content, '\n'); end+1 < len(content) {
		content = content[:end+1]
	}
	lines := bufio.NewReader(bytes.NewReader(content))
	for number := 1; ; number++ {
		line, err := lines.ReadBytes('\n')
		if err == io.EOF {
			break
		}
		var r record
		if err = json.Unmarshal(line, &r); err == nil {
			err = l.apply(r)
		}
		if err != nil {
			return fmt.Errorf("line %d of the journal is damaged: %w", number, err)
		}
	}
	for _, a := range l.attempts {
		a.orphan = true
	}
	return nil
}

// apply changes the state in memory by one record.
func (l *Log) apply(r record) error {
	a := l.attempts[r.Attempt]
	switch r.Type {
	case "journal":
		l.id = r.Journal
	case "run":
		l.tokens[r.Run] = r.Token
	case "begin":
		if a != nil {
			return errors.New("an attempt begins twice")
		}
		l.tokens[r.Run] = max(l.tokens[r.Run], r.Token)
		l.attempts[r.Attempt] = &Attempt{
			Tenant: r.Tenant, Run: r.Run, ID: r.Attempt, Workspace: r.Workspace, SpecHash: r.SpecHash,
			Token: r.Token, more: make(chan struct{}),
		}
	case "intent", "placed", "event":
		if a == nil {
			return errors.New("an unknown attempt")
		}
		if r.Type == "intent" {
			a.Intended = true
			return nil
		}
		if r.Type == "placed" {
			if r.Child == nil {
				return errors.New("no process")
			}
			a.Child = r.Child
			return nil
		}
		if r.Event == nil || r.Event.Source != uint64(len(a.Events))+1 {
			return errors.New("a gap in the events")
		}
		a.Events = append(a.Events, *r.Event)
		close(a.more)
		a.more = make(chan struct{})
	case "forget":
		maps.DeleteFunc(l.attempts, func(_ string, a *Attempt) bool { return a.Run == r.Run })
	case "workspace", "workspace_gone":
		if r.Spec == nil {
			return errors.New("no workspace")
		}
		if r.Type == "workspace" {
			l.workspaces[r.Spec.ID] = *r.Spec
		} else {
			delete(l.workspaces, r.Spec.ID)
		}
	default:
		return fmt.Errorf("unknown record %q", r.Type)
	}
	return nil
}

// compact writes what is still needed into a new file and puts it in place of the old one.
func (l *Log) compact(path string) error {
	records := []record{{Type: "journal", Journal: l.id}}
	for run, token := range l.tokens {
		records = append(records, record{Type: "run", Run: run, Token: token})
	}
	for _, w := range l.workspaces {
		records = append(records, record{Type: "workspace", Spec: &w})
	}
	for _, a := range l.attempts {
		records = append(records, record{
			Type: "begin", Run: a.Run, Attempt: a.ID, Token: a.Token, Tenant: a.Tenant, Workspace: a.Workspace, SpecHash: a.SpecHash,
		})
		if a.Intended {
			records = append(records, record{Type: "intent", Run: a.Run, Attempt: a.ID})
		}
		if a.Child != nil {
			records = append(records, record{Type: "placed", Run: a.Run, Attempt: a.ID, Child: a.Child})
		}
		for _, e := range a.Events {
			records = append(records, record{Type: "event", Run: a.Run, Attempt: a.ID, Event: &e})
		}
	}
	temporary := path + ".new"
	file, err := os.OpenFile(temporary, os.O_CREATE|os.O_TRUNC|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return err
	}
	encoder := json.NewEncoder(file)
	for _, r := range records {
		err = errors.Join(err, encoder.Encode(r))
	}
	if err = errors.Join(err, file.Sync()); err == nil {
		err = os.Rename(temporary, path)
	}
	if err != nil {
		file.Close()
		return err
	}
	l.file = file
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

// store writes a record and then applies it. The caller holds mu. After a failed write nobody knows
// what is on disk, so the journal takes nothing more.
func (l *Log) store(r record) error {
	if l.broken != nil {
		return domain.Errorf(domain.BackendUnavailable, "the journal of the worker cannot be written").Because(l.broken)
	}
	line, err := json.Marshal(r)
	if err == nil {
		_, err = l.file.Write(append(line, '\n'))
	}
	if err == nil && l.durable {
		err = l.file.Sync()
	}
	if err != nil {
		l.broken = err
		return domain.Errorf(domain.BackendUnavailable, "the journal of the worker cannot be written").Because(err)
	}
	return l.apply(r)
}

// ID identifies this journal. A new file has a new one.
func (l *Log) ID() string { return l.id }

// Err says why the journal takes nothing more, or nil.
func (l *Log) Err() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.broken
}

// Begin takes an attempt. For one that is known, fresh is false and nothing is to be done. At most
// limit attempts may be active.
func (l *Log) Begin(req domain.StartRequest, limit int) (status domain.AttemptStatus, fresh bool, err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if a := l.attempts[req.Attempt]; a != nil {
		if a.Run != req.Run || a.SpecHash != req.SpecHash || a.Token != req.Token {
			return status, false, domain.Errorf(domain.Conflict, "this attempt is known with another run, spec or token")
		}
		return a.status(), false, nil
	}
	if l.denied[req.Attempt] {
		return status, false, domain.Errorf(domain.AttemptSuperseded, "this attempt was said to be unknown")
	}
	if highest, known := l.tokens[req.Run]; known && req.Token <= highest {
		return status, false, domain.Errorf(domain.AttemptSuperseded, "a newer attempt of this run is known")
	}
	active := 0
	for _, a := range l.attempts {
		if a.over() {
			continue
		}
		active++
		if a.Run == req.Run {
			return status, false, domain.Errorf(domain.Conflict, "an earlier attempt of this run has not ended")
		}
	}
	if active >= limit {
		return status, false, domain.Errorf(domain.BackendUnavailable, "this backend runs as much as it can")
	}
	err = l.store(record{
		Type: "begin", Run: req.Run, Attempt: req.Attempt, Token: req.Token, Tenant: req.Tenant,
		Workspace: req.Spec.WorkspaceID, SpecHash: req.SpecHash,
	})
	if err != nil {
		return status, false, err
	}
	return l.attempts[req.Attempt].status(), true, nil
}

// Intend records that a process is about to be started. Without it a crash would leave the question
// open whether there was one.
func (l *Log) Intend(attempt string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.attempts[attempt]
	if a == nil {
		return unknown()
	}
	return l.store(record{Type: "intent", Run: a.Run, Attempt: attempt})
}

// Place records which process is about to become the program. Nothing runs before this returns.
func (l *Log) Place(attempt string, child domain.Child) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.attempts[attempt]
	if a == nil {
		return unknown()
	}
	return l.store(record{Type: "placed", Run: a.Run, Attempt: attempt, Child: &child})
}

// Lose says that nobody can observe the attempt any more. Whoever follows its events is told by their end.
// It is not stored, since after a restart the same holds for every attempt that has not ended.
func (l *Log) Lose(attempt string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.attempts[attempt]
	if a == nil || a.over() {
		return
	}
	a.orphan = true
	close(a.more)
	a.more = make(chan struct{})
}

// Take takes up an attempt of an earlier life of the worker, because its program was found again. From then
// on it has events like any other.
func (l *Log) Take(attempt string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.attempts[attempt]
	if a == nil {
		return unknown()
	}
	if l.broken != nil {
		return l.broken
	}
	a.orphan = false
	return nil
}

func unknown() error {
	return domain.Errorf(domain.NotFound, "this backend does not know the attempt")
}

// Append gives an event its number and time, and stores it. After the last one nothing is taken.
func (l *Log) Append(attempt string, event domain.AttemptEvent) (domain.AttemptEvent, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	a := l.attempts[attempt]
	if a == nil {
		return event, unknown()
	}
	n := len(a.Events)
	if n > 0 && a.Events[n-1].Kind.Last() || a.orphan && a.Intended {
		return event, domain.Errorf(domain.InvalidTransition, "the attempt has ended")
	}
	event.Source, event.OccurredAt = uint64(n)+1, time.Now().UTC().Truncate(time.Millisecond)
	if n > 0 && event.OccurredAt.Before(a.Events[n-1].OccurredAt) {
		event.OccurredAt = a.Events[n-1].OccurredAt // The clock was set back.
	}
	return event, l.store(record{Type: "event", Run: a.Run, Attempt: attempt, Event: &event})
}

// Status answers with PhaseUnknown for an attempt that the journal does not have. From then on that
// attempt cannot begin: whoever asked concludes that it never started, and a start command that is
// still under way must not make this wrong.
func (l *Log) Status(run, attempt string) domain.AttemptStatus {
	l.mu.Lock()
	defer l.mu.Unlock()
	if a := l.attempts[attempt]; a != nil && a.Run == run {
		return a.status()
	}
	l.denied[attempt] = true
	return domain.AttemptStatus{Run: run, Attempt: attempt, Phase: domain.PhaseUnknown}
}

// Check compares the token of a command with that of the attempt. It refuses one for a process that an
// earlier life of the worker started, since nobody can reach that any more.
func (l *Log) Check(run, attempt string, token uint64) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if token < l.tokens[run] {
		return domain.Errorf(domain.AttemptSuperseded, "a newer attempt of this run is known")
	}
	a := l.attempts[attempt]
	if a == nil || a.Run != run || a.Token != token {
		return unknown()
	}
	if a.phase() == domain.PhaseIndeterminate {
		return domain.Errorf(domain.OutcomeUnknown, "the worker started this process before its restart and cannot stop it")
	}
	return nil
}

// Attempts returns copies of the attempts that match.
func (l *Log) Attempts(match func(Attempt) bool) []Attempt {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []Attempt
	for _, a := range l.attempts {
		if match(*a) {
			c := *a
			c.Events = slices.Clone(a.Events)
			out = append(out, c)
		}
	}
	slices.SortFunc(out, func(a, b Attempt) int { return int(int64(a.Token) - int64(b.Token)) })
	return out
}

// Active says whether the attempt may still have events.
func (a Attempt) Active() bool { return !a.over() }

// Phase is what is known about the attempt.
func (a Attempt) Phase() domain.Phase { return a.phase() }

// Forget drops the attempts of a run. The highest token stays, so none of them can start again.
func (l *Log) Forget(run string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.store(record{Type: "forget", Run: run})
}

// AddWorkspace and DropWorkspace keep the list of workspaces that this worker made.
func (l *Log) AddWorkspace(spec domain.WorkspaceSpec) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.store(record{Type: "workspace", Spec: &spec})
}

func (l *Log) DropWorkspace(spec domain.WorkspaceSpec) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.store(record{Type: "workspace_gone", Spec: &spec})
}

// Workspace returns a workspace that this worker made and did not destroy.
func (l *Log) Workspace(id string) (domain.WorkspaceSpec, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	spec, ok := l.workspaces[id]
	return spec, ok
}

// Events sends the events from a number on, then new ones, until nothing can follow.
func (l *Log) Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error) {
	l.mu.Lock()
	a := l.attempts[attempt]
	l.mu.Unlock()
	if a == nil || a.Run != run {
		return nil, unknown()
	}
	out := make(chan domain.AttemptEvent)
	next := int(max(from, 1)) - 1
	go func() {
		defer close(out)
		for {
			l.mu.Lock()
			batch, more, over := a.Events[min(next, len(a.Events)):], a.more, a.over()
			l.mu.Unlock()
			for _, e := range batch {
				select {
				case out <- e:
					next++
				case <-ctx.Done():
					return
				}
			}
			if over {
				return
			}
			select {
			case <-more:
			case <-ctx.Done():
				return
			}
		}
	}()
	return out, nil
}
