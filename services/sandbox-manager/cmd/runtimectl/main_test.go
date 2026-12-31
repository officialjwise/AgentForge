package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/protowire"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth/authtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/broker"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	rpc "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/pgtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workerlink"
)

const credential = "synthetic-worker-credential-0123456789"

// stack is everything that a caller sees: the broker behind HTTP, an identity provider, the
// development files and a worker on its stream.
type stack struct {
	*testing.T
	address, decisions      string
	issuer                  *authtest.Issuer
	tenant, project, person string
	log                     *safe
	leave                   func() // Ends the worker.
}

type safe struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *safe) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *safe) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func put(t *testing.T, path string, v any) {
	t.Helper()
	text, err := json.Marshal(v)
	if err == nil {
		err = os.WriteFile(path, text, 0o600)
	}
	if err != nil {
		t.Fatal(err)
	}
}

func newStack(t *testing.T) *stack { return stackWith(t, func(*broker.Config) {}) }

// stackWith changes the settings of the broker.
func stackWith(t *testing.T, change func(*broker.Config)) *stack {
	t.Helper()
	db := pgtest.New(t)
	s := &stack{
		T: t, issuer: authtest.New(t), decisions: t.TempDir(), log: &safe{},
		tenant: domain.NewID(domain.Tenant), project: domain.NewID(domain.Project), person: domain.NewID(domain.User),
	}
	sum := sha256.Sum256([]byte(credential))
	service := func(client, tenant string, may ...auth.Permission) map[string]any {
		return map[string]any{"client_id": client, "service_id": domain.NewID(domain.Service), "tenant_id": tenant, "permissions": may}
	}
	directory := filepath.Join(t.TempDir(), "directory.json")
	put(t, directory, map[string]any{
		"services": []any{
			service("orchestrator", s.tenant, auth.Read, auth.ReadOutput, auth.Execute, auth.ManageWorkspace, auth.ReadFiles, auth.WriteFiles),
			service("settler", s.tenant, auth.Read, auth.Settle), service("viewer", s.tenant, auth.Read), service("stranger", domain.NewID(domain.Tenant), auth.Read, auth.Execute),
		},
		"workers": []any{map[string]any{"credential_sha256": hex.EncodeToString(sum[:]), "tenant_id": s.tenant, "backend_name": "one", "backend_kind": "fake"}},
	})
	who, err := auth.New("test", s.issuer.URL, auth.NewKeys(s.issuer.URL), directory)
	if err != nil {
		t.Fatal(err)
	}
	decisions, err := policy.NewStaticDevVerifier("test", s.decisions)
	if err != nil {
		t.Fatal(err)
	}
	config := broker.Config{
		Stage: "test", Store: store.New(db.Runtime, "test"), Policy: decisions, Log: slog.New(slog.NewJSONHandler(s.log, &slog.HandlerOptions{Level: slog.LevelDebug})),
	}
	change(&config)
	b, err := broker.Start(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(broker.Handler(b, who, 0))
	server.Config.Protocols = new(http.Protocols)
	server.Config.Protocols.SetHTTP1(true)
	server.Config.Protocols.SetUnencryptedHTTP2(true)
	server.Start()
	t.Cleanup(server.Close)
	t.Cleanup(b.Close) // First: it ends the stream of the worker.
	s.address = server.URL
	return s
}

// work connects a worker until the test ends.
func (s *stack) work() {
	s.Helper()
	a, err := fake.New(s.TempDir(), fake.Report(domain.TrustedLocalNone))
	if err != nil {
		s.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	stream, _, err := workerlink.Dial(ctx, s.address, credential)
	if err != nil {
		s.Fatal(err)
	}
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		workerlink.Serve(ctx, stream, a, 0)
	}()
	s.leave = sync.OnceFunc(func() {
		cancel()
		<-ended
		a.Close()
	})
	s.Cleanup(s.leave)
}

func (s *stack) decide(a policy.Action, resource, hash string) string {
	return s.decision(a, resource, hash, "agent", false)
}

func (s *stack) decision(a policy.Action, resource, hash, mode string, asked bool) string {
	var d policy.Document
	d.Decision.ID, d.Decision.Effect, d.Decision.Action = domain.NewID(domain.Decision), "allow", a
	d.Decision.Resource.ID, d.Decision.Resource.Tenant = resource, s.tenant
	d.Binding.Hash, d.Binding.Project, d.Binding.Principal, d.Binding.Mode = hash, s.project, s.person, mode
	d.Binding.Grant, d.Binding.Expires, d.Binding.AskedByPerson = "grant-1", time.Now().Add(time.Hour), asked
	put(s.T, filepath.Join(s.decisions, d.Decision.ID+".json"), d)
	return d.Decision.ID
}

// ctl runs runtimectl as a service.
func (s *stack) ctl(client string, args ...string) (string, error) {
	var out bytes.Buffer
	env := map[string]string{"RUNTIME_ADDRESS": s.address, "RUNTIME_TOKEN": s.issuer.Token(client)}
	ctx, cancel := context.WithTimeout(s.Context(), 30*time.Second)
	defer cancel()
	err := run(ctx, args, func(name string) string { return env[name] }, &out)
	return strings.TrimSpace(out.String()), err
}

func (s *stack) must(args ...string) string {
	s.Helper()
	out, err := s.ctl("orchestrator", args...)
	if err != nil {
		s.Fatalf("%v: %v", args, err)
	}
	return out
}

// begin waits for the worker and makes a workspace on it.
func (s *stack) begin() (backend, workspace string) {
	s.Helper()
	s.work()
	var list runtimev1.ListBackendsResponse
	for limit := time.Now().Add(10 * time.Second); len(list.Backends) == 0; time.Sleep(10 * time.Millisecond) {
		if err := protojson.Unmarshal([]byte(s.must("backends", "list")), &list); err != nil {
			s.Fatal(err)
		}
		if time.Now().After(limit) {
			s.Fatal("the worker does not come")
		}
	}
	backend = list.Backends[0].BackendId
	if l := list.Backends[0].Capabilities.IsolationLevel.Value; l != runtimev1.IsolationLevel_ISOLATION_LEVEL_TRUSTED_LOCAL_NONE {
		s.Errorf("isolation %s", l)
	}

	hash, err := broker.WorkspaceRequest{Project: s.project, Backend: backend, Trust: domain.Trusted, IdleTTL: time.Minute}.Hash()
	if err != nil {
		s.Fatal(err)
	}
	var w runtimev1.Workspace
	out := s.must("workspaces", "create", "-project", s.project, "-backend", backend, "-ttl", "1m", "-key", domain.NewID(domain.Request),
		"-decision", s.decide(policy.CreateWorkspace, s.project, hash))
	if err := protojson.Unmarshal([]byte(out), &w); err != nil || w.State != runtimev1.WorkspaceState_WORKSPACE_STATE_READY {
		s.Fatalf("%s, %v", out, err)
	}
	return backend, w.WorkspaceId
}

// launch starts a run and returns it with its decision.
func (s *stack) launch(workspace string, c domain.Command) (run, decision string) {
	s.Helper()
	spec, err := domain.RunSpec{WorkspaceID: workspace, Trust: domain.Trusted, Command: c}.Normalize()
	if err != nil {
		s.Fatal(err)
	}
	text, err := spec.Canonical()
	if err != nil {
		s.Fatal(err)
	}
	file := filepath.Join(s.TempDir(), "spec.json")
	if err := os.WriteFile(file, text, 0o600); err != nil {
		s.Fatal(err)
	}
	decision = s.decide(policy.StartRun, workspace, s.must("runs", "hash", "-spec", file))
	var r runtimev1.Run
	out := s.must("runs", "create", "-spec", file, "-decision", decision, "-key", domain.NewID(domain.Request))
	if err := protojson.Unmarshal([]byte(out), &r); err != nil || r.PrincipalId != s.person {
		s.Fatalf("%s, %v", out, err)
	}
	return r.RunId, decision
}

// digests looks at the events and the artifacts of a run. Everybody who may see the run sees that there is
// output and how much, but the digest of it is only for those who may read it.
func (s *stack) digests(run string) {
	s.Helper()
	for client, want := range map[string]bool{"orchestrator": true, "viewer": false} {
		c, token := s.as(client)
		list, err := c.ListArtifacts(s.Context(), with(token, &runtimev1.ListArtifactsRequest{RunId: run}))
		if err != nil {
			s.Fatal(err)
		}
		all := list.Msg.Artifacts
		listed := len(all)
		stream, err := c.StreamRunEvents(s.Context(), with(token, &runtimev1.StreamRunEventsRequest{RunId: run, NoFollow: true}))
		if err != nil {
			s.Fatal(err)
		}
		for stream.Receive() {
			for _, a := range []*runtimev1.ArtifactRef{stream.Msg().GetOutputRecorded().GetArtifact(), stream.Msg().GetArtifactCreated().GetArtifact()} {
				if a != nil {
					all = append(all, a)
				}
			}
		}
		if err := errors.Join(stream.Err(), stream.Close()); err != nil {
			s.Error(err)
		}
		if listed == 0 || len(all) == listed {
			s.Errorf("%s: %d artifacts and %d in events, so this shows nothing", client, listed, len(all)-listed)
		}
		for _, a := range all {
			if a.ArtifactId == "" || a.SizeBytes == 0 || (a.Sha256 != "") != want {
				s.Errorf("%s sees %v", client, a)
			}
		}
	}
}

func TestEverything(t *testing.T) {
	s := newStack(t)
	id, w := s.begin()
	const private = "text-that-belongs-in-no-log"
	run, decision := s.launch(w, domain.Command{Argv: []string{"echo", private}, Environment: map[string]string{"NAME": private}})
	var r runtimev1.Run
	lines := strings.Split(s.must("runs", "events", "-run", run, "-follow"), "\n")
	for i, line := range lines {
		var e runtimev1.RunEvent
		if err := protojson.Unmarshal([]byte(line), &e); err != nil || e.Seq != uint64(i)+1 || e.TenantId != s.tenant {
			t.Errorf("event %d: %s, %v", i+1, line, err)
		}
	}
	if err := protojson.Unmarshal([]byte(s.must("runs", "get", "-run", run)), &r); err != nil ||
		r.State != runtimev1.RunState_RUN_STATE_CLOSED || r.Result != runtimev1.RunResult_RUN_RESULT_SUCCEEDED || len(r.Attempts) != 1 {
		t.Errorf("%v, %v", &r, err)
	}
	rest := strings.Split(s.must("runs", "events", "-run", r.RunId, "-from", "5"), "\n")
	if strings.Join(rest, "\n") != strings.Join(lines[4:], "\n") {
		t.Error("the events from number 5 on are others")
	}
	if out := s.must("runs", "output", "-run", r.RunId, "-follow"); out != private {
		t.Errorf("the output is %q", out)
	}
	if out := s.must("runs", "output", "-run", r.RunId, "-from", "5"); out != private[5:] {
		t.Errorf("the output from byte 5 on is %q", out)
	}
	if out := s.must("runs", "output", "-run", r.RunId, "-stream", "stderr"); out != "" {
		t.Errorf("the other output is %q", out)
	}
	for client, want := range map[string]domain.Code{"viewer": domain.Forbidden, "unknown": domain.Forbidden, "stranger": domain.Forbidden} {
		if out, err := s.ctl(client, "runs", "output", "-run", r.RunId); err == nil || !strings.Contains(err.Error(), string(want)) || out != "" {
			t.Errorf("%s reads the output: %q, %v instead of %s", client, out, err, want)
		}
	}
	s.digests(r.RunId)
	if out := s.must("runs", "cancel", "-run", r.RunId); !strings.Contains(out, "RUN_STATE_CLOSED") {
		t.Errorf("cancelling what has ended: %s", out)
	}

	var report runtimev1.CleanupReport
	if err := protojson.Unmarshal([]byte(s.must("runs", "cleanup", "-run", r.RunId)), &report); err != nil || report.ScopeId != r.RunId || report.CleanupId == "" {
		t.Errorf("the cleanup report of the run: %v, %v", &report, err)
	}
	if _, err := s.ctl("orchestrator", "workspaces", "cleanup", "-workspace", w); err == nil || !strings.Contains(err.Error(), string(domain.NotFound)) {
		t.Errorf("a report that is not there: %v", err)
	}
	if _, err := s.ctl("stranger", "runs", "cleanup", "-run", r.RunId); err == nil || !strings.Contains(err.Error(), string(domain.NotFound)) {
		t.Errorf("the report of another tenant: %v", err)
	}

	// Who may not see it.
	for client, want := range map[string]domain.Code{"viewer": domain.Forbidden, "unknown": domain.Forbidden, "stranger": domain.NotFound} {
		if _, err := s.ctl(client, "runs", "cancel", "-run", r.RunId); err == nil || !strings.Contains(err.Error(), string(want)) {
			t.Errorf("%s cancels: %v instead of %s", client, err, want)
		}
	}
	if _, err := s.ctl("viewer", "runs", "get", "-run", r.RunId); err != nil {
		t.Errorf("a viewer looks: %v", err)
	}
	if _, err := s.ctl("orchestrator", "roots", "authorize", "-backend", id, "-root", "/x", "-decision", decision); err == nil || !strings.Contains(err.Error(), string(domain.Forbidden)) {
		t.Errorf("a permission that the service does not have: %v", err)
	}
	s.files(w)
	if out := s.must("workspaces", "destroy", "-workspace", w); !strings.Contains(out, `"removed"`) {
		t.Errorf("destroying: %s", out)
	} else if again := s.must("workspaces", "cleanup", "-workspace", w); again != out {
		t.Errorf("the report afterwards is %s instead of %s", again, out)
	}

	log := s.log.String()
	for what, text := range map[string]string{"the command": private, "the credential": credential, "a token": "eyJ"} {
		if strings.Contains(log, text) {
			t.Errorf("the log has %s", what)
		}
	}
	if !strings.Contains(log, `"correlation_id":"req_`) || !strings.Contains(log, r.RunId) && !strings.Contains(log, s.tenant) {
		t.Error("the log does not say what happened")
	}
}

// A person settles a run whose worker does not come back, with nothing but the tool.
func TestSettleByHand(t *testing.T) {
	s := stackWith(t, func(c *broker.Config) { c.Reconcile = 200 * time.Millisecond })
	_, w := s.begin()
	run, _ := s.launch(w, domain.Command{Argv: []string{fake.Waits}})
	shown := func() *runtimev1.Run {
		t.Helper()
		r := &runtimev1.Run{}
		if err := protojson.Unmarshal([]byte(s.must("runs", "get", "-run", run)), r); err != nil {
			t.Fatal(err)
		}
		return r
	}
	reaches := func(state runtimev1.RunState) *runtimev1.Run {
		t.Helper()
		for limit := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
			if r := shown(); r.State == state {
				return r
			} else if time.Now().After(limit) {
				t.Fatalf("the run is %s and not %s", r.State, state)
			}
		}
	}
	reaches(runtimev1.RunState_RUN_STATE_RUNNING)
	s.leave()
	if r := reaches(runtimev1.RunState_RUN_STATE_UNKNOWN_OUTCOME); !r.NeedsAttention || r.Settlement != nil {
		t.Errorf("before: %v", r)
	}

	const why = "The machine was sold, says the inventory"
	known := map[string]string{}
	for line := range strings.Lines(s.must("runs", "settle-hash", "-run", run, "-statement", "machine_gone", "-reason", why)) {
		name, value, _ := strings.Cut(strings.TrimSpace(line), " ")
		known[name] = value
	}
	settle := func(client, decision string) (string, error) {
		return s.ctl(client, "runs", "settle", "-run", run, "-attempt", known["attempt"], "-statement", "machine_gone", "-reason", why,
			"-seen-seq", known["seen-seq"], "-seen-cleanup", known["seen-cleanup"], "-decision", decision)
	}
	mine := s.decision(policy.SettleRun, run, known["hash"], "plan", true)
	for name, c := range map[string]struct {
		client, decision string
		want             domain.Code
	}{
		"a service without the permission": {"orchestrator", mine, domain.Forbidden},
		"a decision for an agent":          {"settler", s.decision(policy.SettleRun, run, known["hash"], "agent", false), domain.PolicyDenied},
		"a decision without the mark":      {"settler", s.decision(policy.SettleRun, run, known["hash"], "plan", false), domain.PolicyDenied},
	} {
		if out, err := settle(c.client, c.decision); err == nil || !strings.Contains(err.Error(), string(c.want)) || out != "" {
			t.Errorf("%s: %q, %v", name, out, err)
		}
	}
	client, token := s.as("settler")
	marked := &runtimev1.SettleRunRequest{RunId: run, DecisionRef: mine}
	marked.ProtoReflect().SetUnknown(protowire.AppendVarint(protowire.AppendTag(nil, 99, protowire.VarintType), 1))
	if _, err := client.SettleRun(t.Context(), with(token, marked)); code(err) != string(domain.Invalid) {
		t.Errorf("a mark that the service adds: %v", err)
	}

	for range 2 { // The same request again gets the same answer.
		if out, err := settle("settler", mine); err != nil || !strings.Contains(out, "RUN_STATE_CLOSED") {
			t.Fatalf("%q, %v", out, err)
		}
	}
	r := shown()
	if r.State != runtimev1.RunState_RUN_STATE_CLOSED || r.Result != runtimev1.RunResult_RUN_RESULT_UNSPECIFIED || r.ReasonCode != string(domain.OutcomeUnknown) {
		t.Errorf("afterwards: %v", r)
	}
	if x := r.Settlement; x == nil || x.PrincipalId != s.person || x.DecisionRef != mine || x.Worker != "away" ||
		x.Statement != runtimev1.SettlementStatement_SETTLEMENT_STATEMENT_MACHINE_GONE || x.ContradictedAt != nil {
		t.Errorf("the settlement: %v", r.Settlement)
	}
	all := s.must("runs", "events", "-run", run)
	if strings.Count(all, `"settled"`) != 1 || strings.Contains(all, why) || strings.Contains(s.must("runs", "get", "-run", run), why) {
		t.Errorf("the events: %s", all)
	}
	if strings.Contains(s.log.String(), why) {
		t.Error("the log has the words of the person")
	}
}

// Whoever does not read is cut off and can go on from its position. The program does not wait for it.
func TestSlowReaderOfOutput(t *testing.T) {
	const parts = 20
	s := stackWith(t, func(c *broker.Config) { c.Reader = 300 * time.Millisecond })
	_, w := s.begin()
	run, _ := s.launch(w, domain.Command{Argv: []string{fake.Loud, strconv.Itoa(parts)}})
	_, token := s.client()
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	// The smallest window there is, so that the broker soon has to wait for the reader.
	small := &http.Client{Transport: &http.Transport{Protocols: protocols, HTTP2: &http.HTTP2Config{MaxReceiveBufferPerStream: 64 << 10}}}
	// Compressed, the repeated letters would fit into the window all at once.
	plain := connect.WithAcceptCompression("gzip", nil, nil)
	stream, err := rpc.NewCallerServiceClient(small, s.address, connect.WithGRPC(), plain).StreamRunOutput(t.Context(),
		with(token, &runtimev1.StreamRunOutputRequest{RunId: run, Stream: runtimev1.OutputRecorded_STREAM_STDOUT}))
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if !stream.Receive() {
		t.Fatal(stream.Err())
	}
	have := string(stream.Msg().Content)
	refused := func() bool {
		return slices.ContainsFunc(strings.Split(s.log.String(), "\n"), func(line string) bool {
			return strings.Contains(line, "/StreamRunOutput") && strings.Contains(line, "call refused")
		})
	}
	for limit := time.Now().Add(20 * time.Second); !refused(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(limit) {
			t.Fatal("the broker goes on waiting for the reader")
		}
	}
	for stream.Receive() {
		have += string(stream.Msg().Content)
	}
	if stream.Err() == nil {
		t.Error("the reader is not told that this was not everything")
	}
	var whole string
	for i := range parts {
		whole += strings.Repeat(string(rune('a'+i)), 64<<10)
	}
	if len(have) >= len(whole) {
		t.Fatalf("the reader has all %d bytes", len(have))
	}
	s.must("runs", "events", "-run", run, "-follow") // It has ended, whoever reads.
	if have += s.must("runs", "output", "-run", run, "-from", strconv.Itoa(len(have)), "-follow"); have != whole {
		t.Errorf("%d bytes instead of %d", len(have), len(whole))
	}
}

func (s *stack) client() (rpc.CallerServiceClient, string) { return s.as("orchestrator") }

func (s *stack) as(client string) (rpc.CallerServiceClient, string) {
	return rpc.NewCallerServiceClient(workerlink.HTTPClient(), s.address, connect.WithGRPC()), "Bearer " + s.issuer.Token(client)
}

func with[T any](token string, m *T) *connect.Request[T] {
	r := connect.NewRequest(m)
	r.Header().Set("Authorization", token)
	return r
}

func code(err error) string {
	var refusal *connect.Error
	if errors.As(err, &refusal) {
		for _, d := range refusal.Details() {
			if v, err := d.Value(); err == nil {
				if detail, ok := v.(*runtimev1.RuntimeErrorDetail); ok && strings.HasPrefix(detail.CorrelationId, "req_") {
					return detail.Reason
				}
			}
		}
	}
	return ""
}

func (s *stack) files(w string) {
	s.Helper()
	c, token := s.client()
	ctx := s.Context()
	made, err := c.CreateFile(ctx, with(token, &runtimev1.CreateFileRequest{WorkspaceId: w, Path: "a/b.txt", Content: []byte("one\n"), CreateParents: true}))
	if err != nil {
		s.Fatal(err)
	}
	edited, err := c.EditFile(ctx, with(token, &runtimev1.EditFileRequest{WorkspaceId: w, Path: "a/b.txt", ExpectedSha256: made.Msg.Sha256, Content: []byte("one\ntwo\n")}))
	if err != nil || edited.Msg.LinesAdded != 1 || edited.Msg.LinesRemoved != 0 {
		s.Fatalf("%v, %v", edited, err)
	}
	_, err = c.EditFile(ctx, with(token, &runtimev1.EditFileRequest{WorkspaceId: w, Path: "a/b.txt", ExpectedSha256: made.Msg.Sha256, Content: []byte("x")}))
	if code(err) != string(domain.ExpectedHashMismatch) {
		s.Errorf("an edit of old content: %v", err)
	}
	read, err := c.ReadFile(ctx, with(token, &runtimev1.ReadFileRequest{WorkspaceId: w, Path: "a/b.txt"}))
	if err != nil || string(read.Msg.Content) != "one\ntwo\n" || read.Msg.Sha256 != edited.Msg.NewSha256 {
		s.Errorf("%v, %v", read, err)
	}
	for _, path := range []string{"../x", "/etc/hosts", "a/../../x", "a\x00b"} {
		_, err = c.ReadFile(ctx, with(token, &runtimev1.ReadFileRequest{WorkspaceId: w, Path: path}))
		if code(err) != string(domain.PathOutside) {
			s.Errorf("reading %q: %v", path, err)
		}
	}
	for i := range 5 {
		if _, err := c.CreateFile(ctx, with(token, &runtimev1.CreateFileRequest{WorkspaceId: w, Path: "a/" + string(rune('1'+i))})); err != nil {
			s.Fatal(err)
		}
	}
	names, page := "", ""
	for {
		some, err := c.ListFiles(ctx, with(token, &runtimev1.ListFilesRequest{WorkspaceId: w, Path: "a", PageSize: 2, PageToken: page}))
		if err != nil {
			s.Fatal(err)
		}
		for _, e := range some.Msg.Entries {
			names += e.Path + " "
		}
		if page = some.Msg.NextPageToken; page == "" {
			break
		}
	}
	if names != "a/1 a/2 a/3 a/4 a/5 a/b.txt " {
		s.Errorf("the list has %s", names)
	}
	if _, err := c.DeleteFile(ctx, with(token, &runtimev1.DeleteFileRequest{WorkspaceId: w, Path: "a/b.txt", ExpectedSha256: edited.Msg.NewSha256})); err != nil {
		s.Error(err)
	}
}

// What is not right about a request is refused before anything happens.
func TestRefusals(t *testing.T) {
	s := newStack(t)
	c, token := s.client()
	ctx := t.Context()
	for what, header := range map[string]string{
		"nothing": "", "no scheme": token[7:], "another scheme": "Basic " + token[7:], "a changed token": token[:len(token)-4] + "AAAA",
		"the credential of a worker": "Bearer " + credential,
	} {
		_, err := c.ListBackends(ctx, with(header, &runtimev1.ListBackendsRequest{}))
		if code(err) != string(domain.Unauthenticated) || connect.CodeOf(err) != connect.CodeUnauthenticated {
			t.Errorf("%s: %v", what, err)
		}
		stream, err := c.StreamRunEvents(ctx, with(header, &runtimev1.StreamRunEventsRequest{RunId: domain.NewID(domain.Run)}))
		if err != nil {
			t.Fatal(err)
		}
		if stream.Receive() || code(stream.Err()) != string(domain.Unauthenticated) {
			t.Errorf("%s on a stream: %v", what, stream.Err())
		}
		stream.Close()
	}
	// A token opens no worker stream.
	worker, _, err := workerlink.Dial(ctx, s.address, token[7:])
	if err != nil {
		t.Fatal(err)
	}
	worker.Send(&runtimev1.WorkerMessage{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: &runtimev1.Hello{}}})
	if _, err := worker.Receive(); code(err) != string(domain.Unauthenticated) {
		t.Errorf("a service as a worker: %v", err)
	}

	unknown := &runtimev1.GetRunRequest{RunId: domain.NewID(domain.Run)}
	unknown.ProtoReflect().SetUnknown(protowire.AppendVarint(protowire.AppendTag(nil, 99, protowire.VarintType), 1))
	if _, err := c.GetRun(ctx, with(token, unknown)); code(err) != string(domain.Invalid) {
		t.Errorf("a field that nobody knows: %v", err)
	}
	if _, err := c.GetRun(ctx, with(token, &runtimev1.GetRunRequest{RunId: "run_1"})); code(err) != string(domain.Invalid) {
		t.Errorf("a wrong ID: %v", err)
	}
	if _, err := c.GetRun(ctx, with(token, &runtimev1.GetRunRequest{RunId: domain.NewID(domain.Run)})); code(err) != string(domain.NotFound) {
		t.Errorf("a run that does not exist: %v", err)
	}
	if _, err := c.ListBackends(ctx, with(token, &runtimev1.ListBackendsRequest{PageToken: "!"})); code(err) != string(domain.Invalid) {
		t.Errorf("a wrong page token: %v", err)
	}
	s.issuer.Down.Store(true)
	for path, want := range map[string]int{"/healthz": 204, "/readyz": 204, "/": 404} {
		r, err := http.Get(s.address + path)
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, r.Body)
		r.Body.Close()
		if r.StatusCode != want {
			t.Errorf("%s: %d", path, r.StatusCode)
		}
	}
}

func TestUsage(t *testing.T) {
	none := func(string) string { return "" }
	for _, args := range [][]string{{}, {"runs"}, {"runs", "unknown"}, {"runs", "get", "-x"}, {"runs", "get", "left", "over"}} {
		if err := run(t.Context(), args, none, io.Discard); err == nil || !strings.HasPrefix(err.Error(), "usage:") {
			t.Errorf("%v: %v", args, err)
		}
	}
	away := func(string) string { return "http://example.com:7410" }
	if err := run(t.Context(), []string{"backends", "list"}, away, io.Discard); err == nil {
		t.Error("a token goes to an address that is not on this machine")
	}
	var out bytes.Buffer
	if err := run(t.Context(), []string{"contract-test", "-backend", "fake"}, none, &out); err != nil || !strings.Contains(out.String(), "no isolation") {
		t.Errorf("%v\n%s", err, out.String())
	}
}
