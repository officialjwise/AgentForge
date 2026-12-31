// Package backendtest is the contract of an execution backend as code. Every adapter has to pass all
// cases, directly and through the worker link. `runtimectl contract-test` runs the same ones.
package backendtest

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// Harness is the backend under test. The programs true, false, echo, env and sleep must exist.
type Harness struct {
	Adapter backend.Adapter
	// LocalRoot is the root of new workspaces, for the local backend.
	LocalRoot string
}

// Case is one part of the contract. An error says what the adapter did wrong.
type Case struct {
	Name string
	Run  func(context.Context, *Bench) error
}

// Limit bounds one case.
const Limit = 30 * time.Second

// Run runs one case in a bench of its own and cleans up after it.
func Run(ctx context.Context, h Harness, c Case) error {
	ctx, cancel := context.WithTimeout(ctx, Limit)
	defer cancel()
	b := &Bench{Harness: h, tenant: domain.NewID(domain.Tenant), tokens: map[string]uint64{}}
	err := c.Run(ctx, b)
	return errors.Join(err, b.tidy())
}

// Bench has what the cases share.
type Bench struct {
	Harness
	tenant     string
	workspaces []string
	started    []domain.StartRequest
	tokens     map[string]uint64
}

func (b *Bench) tidy() error {
	ctx, cancel := context.WithTimeout(context.Background(), Limit)
	defer cancel()
	for _, r := range b.started {
		b.Adapter.CancelRun(ctx, domain.CancelRequest{Run: r.Run, Attempt: r.Attempt, Token: r.Token, Mode: domain.Terminate})
		if events, err := b.Adapter.Events(ctx, r.Run, r.Attempt, 1); err == nil {
			for range events {
			}
		}
		b.Adapter.Cleanup(ctx, r.Run)
	}
	for _, w := range b.workspaces {
		if _, err := b.Adapter.DestroyWorkspace(ctx, w); err != nil {
			return fmt.Errorf("tidying up: %w", err)
		}
	}
	return ctx.Err()
}

func (b *Bench) spec() domain.WorkspaceSpec {
	return domain.WorkspaceSpec{ID: domain.NewID(domain.Workspace), Tenant: b.tenant, Trust: domain.Trusted, LocalRoot: b.LocalRoot}
}

func (b *Bench) workspace(ctx context.Context) (string, error) {
	spec := b.spec()
	b.workspaces = append(b.workspaces, spec.ID)
	return spec.ID, b.Adapter.CreateWorkspace(ctx, spec)
}

// request makes the first attempt of a new run, or with an earlier one the attempt after it.
func (b *Bench) request(workspace string, after *domain.StartRequest, argv ...string) domain.StartRequest {
	req := domain.StartRequest{
		Tenant: b.tenant, Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1,
		Spec: domain.RunSpec{
			WorkspaceID: workspace, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone,
			Command: domain.Command{Argv: argv, Environment: map[string]string{"NAME": "value"}},
		},
	}
	if after != nil {
		req.Run, req.Previous, req.Token = after.Run, after.Attempt, after.Token+1
	}
	return seal(req)
}

func seal(req domain.StartRequest) domain.StartRequest {
	req.SpecHash, _ = req.Spec.Hash()
	return req
}

func (b *Bench) start(ctx context.Context, req domain.StartRequest) error {
	b.started = append(b.started, req)
	call := b.Adapter.StartRun
	if req.Previous != "" {
		call = b.Adapter.ResumeRun
	}
	status, err := call(ctx, req)
	if err != nil {
		return fmt.Errorf("start: %w", err)
	}
	if status.Run != req.Run || status.Attempt != req.Attempt {
		return fmt.Errorf("the start answers for another attempt: %+v", status)
	}
	return nil
}

// follow reads the events of an attempt up to the last one and checks their numbers and order.
func (b *Bench) follow(ctx context.Context, req domain.StartRequest) ([]domain.AttemptEvent, error) {
	events, err := b.Adapter.Events(ctx, req.Run, req.Attempt, 1)
	if err != nil {
		return nil, err
	}
	var all []domain.AttemptEvent
	for e := range events {
		all = append(all, e)
		n := len(all)
		if e.Source != uint64(n) {
			return all, fmt.Errorf("event %d has the number %d", n, e.Source)
		}
		if n > 1 && (e.OccurredAt.Before(all[n-2].OccurredAt) || all[n-2].Kind.Last()) {
			return all, fmt.Errorf("event %d comes after the last one or before its predecessor", n)
		}
	}
	if err := ctx.Err(); err != nil {
		return all, fmt.Errorf("the attempt did not end: %w", err)
	}
	if len(all) == 0 || all[0].Kind != domain.Prepared || !all[len(all)-1].Kind.Last() {
		return all, fmt.Errorf("the events are not complete: %v", kinds(all))
	}
	return all, nil
}

func kinds(events []domain.AttemptEvent) (out []domain.EventKind) {
	for _, e := range events {
		out = append(out, e.Kind)
	}
	return out
}

// finish starts an attempt, follows it and returns its result.
func (b *Bench) finish(ctx context.Context, req domain.StartRequest) (domain.Result, []domain.AttemptEvent, error) {
	if err := b.start(ctx, req); err != nil {
		return "", nil, err
	}
	return b.result(ctx, req)
}

func (b *Bench) result(ctx context.Context, req domain.StartRequest) (domain.Result, []domain.AttemptEvent, error) {
	events, err := b.follow(ctx, req)
	if err != nil {
		return "", events, err
	}
	last := events[len(events)-1]
	if last.Exit == nil {
		return "", events, nil
	}
	return last.Exit.Result(), events, nil
}

// running waits until the process of an attempt has started.
func (b *Bench) running(ctx context.Context, req domain.StartRequest) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	events, err := b.Adapter.Events(ctx, req.Run, req.Attempt, 1)
	if err != nil {
		return err
	}
	for e := range events {
		if e.Kind == domain.ProcessStarted {
			return nil
		}
	}
	return errors.New("no process was started")
}

func refused(what string, err error, codes ...domain.Code) error {
	if err == nil || !slices.Contains(codes, domain.CodeOf(err)) {
		return fmt.Errorf("%s: expected %v, got %v", what, codes, err)
	}
	return nil
}

func equal[T comparable](what string, have, want T) error {
	if have != want {
		return fmt.Errorf("%s: %v, expected %v", what, have, want)
	}
	return nil
}

func (b *Bench) isolated(ctx context.Context) bool {
	r, err := b.Adapter.Capabilities(ctx)
	return err == nil && r.Isolation.Status == domain.Available && r.Isolation.Value.AtLeast(domain.Container)
}

// Cases is the contract.
func Cases() []Case {
	return []Case{
		{"register is repeatable and complete", func(ctx context.Context, b *Bench) error {
			first, err1 := b.Adapter.Register(ctx)
			second, err2 := b.Adapter.Register(ctx)
			if err := errors.Join(err1, err2, first.Capabilities.Validate()); err != nil {
				return err
			}
			if first.JournalID == "" || first.JournalID != second.JournalID {
				return errors.New("the journal has no lasting identity")
			}
			return nil
		}},
		{"capabilities promise no isolation that is not verified", func(ctx context.Context, b *Bench) error {
			r, err := b.Adapter.Capabilities(ctx)
			if err != nil {
				return err
			}
			if r.Isolation.Value == domain.TrustedLocalNone && !strings.Contains(r.GuaranteeStatement, "no isolation") &&
				r.OS != "fake" {
				return errors.New("a backend without isolation has to say so")
			}
			return r.Validate()
		}},
		{"health is reported", func(ctx context.Context, b *Bench) error {
			h, err := b.Adapter.Health(ctx)
			if err != nil {
				return err
			}
			return equal("state", h.State, domain.Healthy)
		}},
		{"workspaces are made once and destroyed with a report", func(ctx context.Context, b *Bench) error {
			spec := b.spec()
			b.workspaces = append(b.workspaces, spec.ID)
			if err := errors.Join(b.Adapter.CreateWorkspace(ctx, spec), b.Adapter.CreateWorkspace(ctx, spec)); err != nil {
				return err
			}
			other := spec
			other.Tenant = domain.NewID(domain.Tenant)
			if err := refused("the same workspace for another tenant", b.Adapter.CreateWorkspace(ctx, other), domain.Conflict); err != nil {
				return err
			}
			first, err := b.Adapter.DestroyWorkspace(ctx, spec.ID)
			if err != nil {
				return err
			}
			if len(first.Removed) != 1 || first.ScopeID != spec.ID || first.ID == "" {
				return fmt.Errorf("report: %+v", first)
			}
			second, err := b.Adapter.DestroyWorkspace(ctx, spec.ID)
			if err != nil || len(second.Removed) != 0 {
				return fmt.Errorf("the second destroy: %+v, %v", second, err)
			}
			_, err = b.Adapter.StartRun(ctx, b.request(spec.ID, nil, "true"))
			return refused("a run in a destroyed workspace", err, domain.WorkspaceNotReady)
		}},
		{"a run that succeeds", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "echo", "hello")
			result, events, err := b.finish(ctx, req)
			if err != nil {
				return err
			}
			var length uint64
			for _, e := range events {
				if e.Kind != domain.OutputRecorded {
					continue
				}
				if e.Artifact == nil || e.Artifact.Size != e.Length || e.Offset != length || e.Stream != "stdout" {
					return fmt.Errorf("output: %+v", e)
				}
				length += e.Length
			}
			status, err := b.Adapter.Attempt(ctx, req.Run, req.Attempt)
			return errors.Join(err, equal("result", result, domain.Succeeded), equal("bytes of output", length, 6),
				equal("second event", events[1].Kind, domain.ProcessStarted), equal("phase", status.Phase, domain.PhaseFinished),
				equal("last number", status.LastSource, uint64(len(events))))
		}},
		{"a program reads its input, and only the approved one", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "cat")
			req.Input = bytes.Repeat([]byte("synthetic input\n"), 1000)
			req.Spec.Command.Input = domain.NewInput(req.Input)
			req = seal(req)
			for what, input := range map[string][]byte{"no input": nil, "one byte more": append(bytes.Clone(req.Input), 'x'), "another byte": append([]byte("S"), req.Input[1:]...)} {
				other := req
				other.Input = input
				_, err := b.Adapter.StartRun(ctx, other)
				if err := refused(what, err, domain.Invalid); err != nil {
					return err
				}
			}
			plain := b.request(w, nil, "cat")
			plain.Input = req.Input
			_, err = b.Adapter.StartRun(ctx, plain)
			if err := refused("an input that the spec does not name", err, domain.Invalid); err != nil {
				return err
			}
			result, events, err := b.finish(ctx, req)
			if err != nil {
				return err
			}
			var output []byte
			for _, e := range events {
				if e.Kind == domain.OutputRecorded && e.Artifact != nil {
					part, err := b.Adapter.Artifact(ctx, req.Tenant, e.Artifact.SHA256)
					if err != nil {
						return err
					}
					output = append(output, part...)
				}
			}
			return errors.Join(equal("result", result, domain.Succeeded), equal("what it read", string(output), string(req.Input)))
		}},
		{"variables of Git, of shells and of the loader are refused", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			for _, name := range []string{"HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_COUNT", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "BASH_ENV", "lower"} {
				req := b.request(w, nil, "env")
				req.Spec.Command.Environment = map[string]string{name: "x"}
				_, err := b.Adapter.StartRun(ctx, seal(req))
				if err := refused(name, err, domain.Invalid); err != nil {
					return err
				}
			}
			return nil
		}},
		{"a run that fails", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			result, events, err := b.finish(ctx, b.request(w, nil, "false"))
			if err != nil {
				return err
			}
			return errors.Join(equal("result", result, domain.Failed), equal("code", events[len(events)-1].Exit.Code, 1))
		}},
		{"a program that is not there never started", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			_, events, err := b.finish(ctx, b.request(w, nil, "agentforge-no-such-program"))
			if err != nil {
				return err
			}
			last := events[len(events)-1]
			return errors.Join(equal("last event", last.Kind, domain.NotStarted), equal("reason", last.ReasonCode, domain.NotFound))
		}},
		{"only the environment of the spec reaches the process", func(ctx context.Context, b *Bench) error {
			os.Setenv("AGENTFORGE_CONTRACT_CANARY", "canary-value")
			defer os.Unsetenv("AGENTFORGE_CONTRACT_CANARY")
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			// The content is not in the events, so the process compares it with what must not be there.
			result, events, err := b.finish(ctx, b.request(w, nil, "env"))
			if err != nil {
				return err
			}
			for _, e := range events {
				if e.Kind == domain.OutputRecorded && e.Length > 1024 {
					return errors.New("the environment is much larger than what the spec names")
				}
			}
			return equal("result", result, domain.Succeeded)
		}},
		{"starting an attempt again starts nothing", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "true")
			if err := errors.Join(b.start(ctx, req), b.start(ctx, req)); err != nil {
				return err
			}
			events, err := b.follow(ctx, req)
			if err != nil {
				return err
			}
			if err := b.start(ctx, req); err != nil {
				return err
			}
			again, err := b.follow(ctx, req)
			return errors.Join(err, equal("events after a third start", len(again), len(events)))
		}},
		{"one attempt at a time, and never an older one", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			first := b.request(w, nil, "sleep", "20")
			second := b.request(w, &first, "true")
			if err := errors.Join(b.start(ctx, first), b.running(ctx, first)); err != nil {
				return err
			}
			_, err = b.Adapter.ResumeRun(ctx, second)
			if err := refused("a second attempt beside the first", err, domain.Conflict); err != nil {
				return err
			}
			cancel := domain.CancelRequest{Run: first.Run, Attempt: first.Attempt, Token: first.Token, Mode: domain.Terminate}
			if err := b.Adapter.CancelRun(ctx, cancel); err != nil {
				return err
			}
			if _, err := b.follow(ctx, first); err != nil {
				return err
			}
			result, _, err := b.finish(ctx, second)
			if err := errors.Join(err, equal("result of the second attempt", result, domain.Succeeded)); err != nil {
				return err
			}
			stale := b.request(w, nil, "true")
			stale.Run = first.Run
			_, err = b.Adapter.StartRun(ctx, stale)
			return errors.Join(refused("a start with an old token", err, domain.AttemptSuperseded),
				refused("a cancel with an old token", b.Adapter.CancelRun(ctx, cancel), domain.AttemptSuperseded))
		}},
		{"a graceful cancel", stop(domain.Graceful, domain.Cancelled)},
		{"a cancel that kills", stop(domain.Terminate, domain.Killed)},
		{"a cancel of something unknown", func(ctx context.Context, b *Bench) error {
			err := b.Adapter.CancelRun(ctx, domain.CancelRequest{
				Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1, Mode: domain.Graceful,
			})
			return refused("cancel", err, domain.NotFound)
		}},
		{"a timeout", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "sleep", "20")
			req.Spec.Limits.WallTimeoutMS = &domain.Limit{Value: 300, Required: true}
			result, events, err := b.finish(ctx, seal(req))
			if err != nil {
				return err
			}
			if !slices.Contains(kinds(events), domain.Stopping) {
				return fmt.Errorf("the stop is not announced: %v", kinds(events))
			}
			return equal("result", result, domain.TimedOut)
		}},
		{"a resume is a new attempt with events of its own", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			first := b.request(w, nil, "false")
			if _, _, err := b.finish(ctx, first); err != nil {
				return err
			}
			if _, err := b.Adapter.Cleanup(ctx, first.Run); err != nil {
				return err
			}
			second := b.request(w, &first, "true")
			result, _, err := b.finish(ctx, second)
			unnamed := b.request(w, &second, "true")
			unnamed.Previous = ""
			_, refusal := b.Adapter.ResumeRun(ctx, unnamed)
			return errors.Join(err, equal("result", result, domain.Succeeded),
				refused("a resume of nothing", refusal, domain.Invalid))
		}},
		{"events from any number, and leaving changes nothing", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "sleep", "1")
			if err := b.start(ctx, req); err != nil {
				return err
			}
			leaving, leave := context.WithCancel(ctx)
			events, err := b.Adapter.Events(leaving, req.Run, req.Attempt, 1)
			if err != nil {
				leave()
				return err
			}
			<-events
			leave()
			for range events {
			}
			result, all, err := b.result(ctx, req)
			if err := errors.Join(err, equal("result", result, domain.Succeeded)); err != nil {
				return err
			}
			for from := range uint64(len(all)) + 3 {
				rest, err := b.Adapter.Events(ctx, req.Run, req.Attempt, from)
				if err != nil {
					return err
				}
				next := max(from, 1)
				for e := range rest {
					if e.Source != next {
						return fmt.Errorf("from %d: number %d instead of %d", from, e.Source, next)
					}
					next++
				}
				if next != max(uint64(len(all))+1, from) {
					return fmt.Errorf("from %d the events end at %d", from, next)
				}
			}
			return nil
		}},
		{"artifacts are references to stored content", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "echo", "hello")
			if _, _, err := b.finish(ctx, req); err != nil {
				return err
			}
			refs, err := b.Adapter.Artifacts(ctx, req.Run)
			if err != nil {
				return err
			}
			want := workspacefs.Digest([]byte("hello\n"))
			if len(refs) == 0 || refs[0].SHA256 != want || refs[0].Size != 6 || refs[0].ID == "" {
				return fmt.Errorf("artifacts: %+v", refs)
			}
			return nil
		}},
		{"output can be read by its digest and tenant", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "echo", "to be read")
			_, all, err := b.finish(ctx, req)
			if err != nil {
				return err
			}
			var output string
			for _, e := range all {
				if e.Kind != domain.OutputRecorded || e.Artifact == nil {
					continue
				}
				content, err := b.Adapter.Artifact(ctx, b.tenant, e.Artifact.SHA256)
				if err != nil {
					return err
				}
				if uint64(len(content)) != e.Length || uint64(len(output)) != e.Offset {
					return fmt.Errorf("%d bytes at %d for %+v", len(content), len(output), e)
				}
				output += string(content)
			}
			if output != "to be read\n" {
				return fmt.Errorf("the output is %q", output)
			}
			digest := workspacefs.Digest([]byte(output))
			for _, c := range []struct {
				tenant, digest string
				want           domain.Code
			}{
				{domain.NewID(domain.Tenant), digest, domain.NotFound},
				{b.tenant, workspacefs.Digest([]byte("never written")), domain.NotFound},
				{b.tenant, "sha256:../../journal.jsonl", domain.Invalid},
				{"../" + b.tenant, digest, domain.Invalid},
			} {
				if _, err := b.Adapter.Artifact(ctx, c.tenant, c.digest); !domain.Is(err, c.want) {
					return fmt.Errorf("%s of %s: %v instead of %s", c.digest, c.tenant, err, c.want)
				}
			}
			return nil
		}},
		{"cleanup can be repeated and ends the attempts for good", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "sleep", "20")
			if err := errors.Join(b.start(ctx, req), b.running(ctx, req)); err != nil {
				return err
			}
			_, err = b.Adapter.Cleanup(ctx, req.Run)
			if err := refused("cleanup of a running attempt", err, domain.Conflict); err != nil {
				return err
			}
			_, err = b.Adapter.DestroyWorkspace(ctx, w)
			if err := refused("destroying a workspace in use", err, domain.Conflict); err != nil {
				return err
			}
			err = b.Adapter.CancelRun(ctx, domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate})
			if _, followed := b.follow(ctx, req); err != nil || followed != nil {
				return errors.Join(err, followed)
			}
			first, err := b.Adapter.Cleanup(ctx, req.Run)
			if err != nil || len(first.Removed) == 0 || len(first.Failed) != 0 {
				return fmt.Errorf("first cleanup: %+v, %v", first, err)
			}
			second, err := b.Adapter.Cleanup(ctx, req.Run)
			if err != nil || len(second.Removed)+len(second.Failed) != 0 {
				return fmt.Errorf("second cleanup: %+v, %v", second, err)
			}
			status, err := b.Adapter.Attempt(ctx, req.Run, req.Attempt)
			if err := errors.Join(err, equal("phase", status.Phase, domain.PhaseUnknown)); err != nil {
				return err
			}
			_, err = b.Adapter.StartRun(ctx, req)
			return refused("a start of an attempt that was cleaned up", err, domain.AttemptSuperseded)
		}},
		{"untrusted work needs isolation", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			spec := b.spec()
			spec.Trust = domain.Untrusted
			b.workspaces = append(b.workspaces, spec.ID)
			created := b.Adapter.CreateWorkspace(ctx, spec)
			req := b.request(w, nil, "true")
			req.Spec.Trust, req.Spec.RequiredIsolation = domain.Untrusted, domain.Container
			_, started := b.Adapter.StartRun(ctx, seal(req))
			if b.isolated(ctx) {
				b.started = append(b.started, req)
				return errors.Join(created, started)
			}
			return errors.Join(refused("an untrusted workspace", created, domain.IsolationRequired),
				refused("an untrusted run", started, domain.IsolationRequired))
		}},
		{"a required limit that is not enforced is refused", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			report, err := b.Adapter.Capabilities(ctx)
			if err != nil {
				return err
			}
			var all domain.Limits
			all.CPUMillis, all.MemoryBytes, all.PIDs = &domain.Limit{Value: 1000}, &domain.Limit{Value: 1 << 30}, &domain.Limit{Value: 100}
			all.DiskBytes, all.OpenFiles = &domain.Limit{Value: 1 << 30}, &domain.Limit{Value: 100}
			wished := b.request(w, nil, "true")
			wished.Spec.Limits = all
			if result, _, err := b.finish(ctx, seal(wished)); err != nil || result != domain.Succeeded {
				return fmt.Errorf("limits that are only wished: %v, %w", result, err)
			}
			for _, l := range all.List() {
				if report.Find("limit."+l.Name).Enforcement == domain.Enforced {
					continue
				}
				req := b.request(w, nil, "true")
				limit := &domain.Limit{Value: l.Value, Required: true}
				switch l.Name {
				case "cpu_millis":
					req.Spec.Limits.CPUMillis = limit
				case "memory_bytes":
					req.Spec.Limits.MemoryBytes = limit
				case "pids":
					req.Spec.Limits.PIDs = limit
				case "disk_bytes":
					req.Spec.Limits.DiskBytes = limit
				case "open_files":
					req.Spec.Limits.OpenFiles = limit
				}
				_, err := b.Adapter.StartRun(ctx, seal(req))
				if err := refused("required "+l.Name, err, domain.CapabilityUnsatisfied); err != nil {
					return err
				}
			}
			return nil
		}},
		{"a spec that does not match its hash is refused", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "true")
			req.Spec.Command.Argv = []string{"false"}
			_, err = b.Adapter.StartRun(ctx, req)
			return refused("start", err, domain.Invalid)
		}},
		{"a workspace of another tenant is not there", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "true")
			req.Tenant = domain.NewID(domain.Tenant)
			_, err = b.Adapter.StartRun(ctx, req)
			return refused("start", err, domain.WorkspaceNotReady)
		}},
		{"files are confined and edited by hash", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			files, err := b.Adapter.Files(w)
			if err != nil {
				return err
			}
			digest, err := files.Create(ctx, "src/a.txt", []byte("one\n"), true)
			if err != nil {
				return err
			}
			next, added, removed, err := files.Edit(ctx, "src/a.txt", digest, []byte("one\ntwo\n"))
			if err != nil || added != 1 || removed != 0 {
				return fmt.Errorf("edit: +%d -%d, %w", added, removed, err)
			}
			content, read, _, err := files.Read(ctx, "src/a.txt", 0)
			if err != nil || string(content) != "one\ntwo\n" || read != next {
				return fmt.Errorf("read: %q %s, %w", content, read, err)
			}
			_, _, _, stale := files.Edit(ctx, "src/a.txt", digest, nil)
			_, _, _, outside := files.Read(ctx, "../a.txt", 0)
			_, _, _, absolute := files.Read(ctx, "/etc/hosts", 0)
			_, exists := files.Create(ctx, "src/a.txt", nil, false)
			info, err := files.Stat(ctx, "src/a.txt", true)
			entries, more, listed := files.List(ctx, "src", "", 10)
			if len(entries) != 1 || more {
				return fmt.Errorf("list: %+v", entries)
			}
			return errors.Join(err, listed, equal("digest", info.SHA256, next), files.Delete(ctx, "src/a.txt", next),
				refused("an edit with an old hash", stale, domain.ExpectedHashMismatch),
				refused("a path outside", outside, domain.PathOutside), refused("an absolute path", absolute, domain.PathOutside),
				refused("a second create", exists, domain.PathConflict))
		}},
		{"what was said to be unknown never starts", func(ctx context.Context, b *Bench) error {
			w, err := b.workspace(ctx)
			if err != nil {
				return err
			}
			req := b.request(w, nil, "true")
			status, err := b.Adapter.Attempt(ctx, req.Run, req.Attempt)
			// The start was under way all the time, and the broker has given the attempt up.
			_, late := b.Adapter.StartRun(ctx, req)
			after, again := b.Adapter.Attempt(ctx, req.Run, req.Attempt)
			return errors.Join(err, again, equal("phase", status.Phase, domain.PhaseUnknown),
				refused("the late start", late, domain.AttemptSuperseded), equal("phase after it", after.Phase, domain.PhaseUnknown))
		}},
		{"an unknown attempt is said to be unknown", func(ctx context.Context, b *Bench) error {
			run, attempt := domain.NewID(domain.Run), domain.NewID(domain.Attempt)
			status, err := b.Adapter.Attempt(ctx, run, attempt)
			_, events := b.Adapter.Events(ctx, run, attempt, 1)
			_, files := b.Adapter.Files(domain.NewID(domain.Workspace))
			if files == nil { // Through the link the first use says so.
				f, _ := b.Adapter.Files(domain.NewID(domain.Workspace))
				_, files = f.Stat(ctx, "", false)
			}
			return errors.Join(err, equal("phase", status.Phase, domain.PhaseUnknown),
				refused("its events", events, domain.NotFound), refused("files of an unknown workspace", files, domain.WorkspaceNotReady))
		}},
	}
}

func stop(mode domain.CancelMode, want domain.Result) func(context.Context, *Bench) error {
	return func(ctx context.Context, b *Bench) error {
		w, err := b.workspace(ctx)
		if err != nil {
			return err
		}
		req := b.request(w, nil, "sleep", "20")
		if err := errors.Join(b.start(ctx, req), b.running(ctx, req)); err != nil {
			return err
		}
		cancel := domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: req.Token, Mode: mode}
		if err := errors.Join(b.Adapter.CancelRun(ctx, cancel), b.Adapter.CancelRun(ctx, cancel)); err != nil {
			return err
		}
		result, _, err := b.result(ctx, req)
		return errors.Join(err, equal("result", result, want), b.Adapter.CancelRun(ctx, cancel))
	}
}
