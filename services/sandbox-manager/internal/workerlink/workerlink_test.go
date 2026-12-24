package workerlink

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"
	"time"

	"connectrpc.com/connect"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/backendtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
)

type service struct {
	silence time.Duration
	links   chan *Link
	ended   chan error
}

func (s *service) Connect(ctx context.Context, stream *connect.BidiStream[runtimev1.WorkerMessage, runtimev1.BrokerCommand]) error {
	link, err := Accept(stream, s.silence)
	if err != nil {
		s.ended <- err
		return err
	}
	s.links <- link
	err = link.Serve(ctx)
	s.ended <- err
	return err
}

// listen starts a broker's end on loopback, with real HTTP/2.
func listen(t *testing.T, silence time.Duration) (*service, string) {
	t.Helper()
	s := &service{silence: silence, links: make(chan *Link, 10), ended: make(chan error, 10)}
	mux := http.NewServeMux()
	mux.Handle(runtimev1connect.NewWorkerServiceHandler(s, connect.WithReadMaxBytes(MaxMessage)))
	server := httptest.NewUnstartedServer(mux)
	server.Config.Protocols = new(http.Protocols)
	server.Config.Protocols.SetUnencryptedHTTP2(true)
	server.Start()
	t.Cleanup(server.Close)
	return s, server.URL
}

// join connects an adapter and returns the broker's view of it, and what ends the connection.
func join(t *testing.T, s *service, address string, a backend.Adapter, every time.Duration) (*Link, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	stream, _, err := Dial(ctx, address, "x")
	if err != nil {
		t.Fatal(err)
	}
	go Serve(ctx, stream, a, every)
	select {
	case l := <-s.links:
		return l, cancel
	case err := <-s.ended:
		t.Fatal(err)
	case <-time.After(10 * time.Second):
		t.Fatal("nobody connected")
	}
	return nil, nil
}

func scripted(t *testing.T) *fake.Adapter {
	t.Helper()
	a, err := fake.New(t.TempDir(), fake.Report(domain.TrustedLocalNone))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.Close() })
	return a
}

// The whole contract holds through the link as well.
func TestContractThroughTheLink(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	here, err := local.New(local.Config{State: t.TempDir(), Roots: []string{root}, Build: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { here.Close() })
	for name, h := range map[string]backendtest.Harness{"fake": {Adapter: scripted(t)}, "local": {Adapter: here, LocalRoot: root}} {
		s, address := listen(t, 0)
		h.Adapter, _ = join(t, s, address, h.Adapter, 0)
		for _, c := range backendtest.Cases() {
			t.Run(name+"/"+c.Name, func(t *testing.T) {
				if err := backendtest.Run(t.Context(), h, c); err != nil {
					t.Error(err)
				}
			})
		}
	}
}

func launch(t *testing.T, a backend.Adapter, argv ...string) domain.StartRequest {
	t.Helper()
	w := domain.WorkspaceSpec{ID: domain.NewID(domain.Workspace), Tenant: domain.NewID(domain.Tenant), Trust: domain.Trusted}
	if err := a.CreateWorkspace(t.Context(), w); err != nil {
		t.Fatal(err)
	}
	spec := domain.RunSpec{WorkspaceID: w.ID, Trust: domain.Trusted, RequiredIsolation: domain.TrustedLocalNone, Command: domain.Command{Argv: argv}}
	hash, _ := spec.Hash()
	req := domain.StartRequest{Tenant: w.Tenant, Run: domain.NewID(domain.Run), Attempt: domain.NewID(domain.Attempt), Token: 1, Spec: spec, SpecHash: hash}
	if _, err := a.StartRun(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	return req
}

// A slow reader of one attempt neither loses events nor stops the others.
func TestSlowReader(t *testing.T) {
	const lines = 1500 // Several times the queue.
	s, address := listen(t, 0)
	link, _ := join(t, s, address, scripted(t), 0)
	req := launch(t, link, fake.Chatty, strconv.Itoa(lines))
	events, err := link.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	<-events
	other := launch(t, link, "true")
	quick, err := link.Events(t.Context(), other.Run, other.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	for range quick {
	}
	want := uint64(2)
	var last domain.AttemptEvent
	for e := range events {
		if want%400 == 0 {
			time.Sleep(20 * time.Millisecond)
		}
		if e.Source != want {
			t.Fatalf("number %d instead of %d", e.Source, want)
		}
		want++
		last = e
	}
	if last.Kind != domain.ProcessExited || want != lines+4 {
		t.Errorf("the events end with %s, next number %d", last.Kind, want)
	}
}

// A lost connection ends no attempt. After it returns, the broker reads on where it stopped.
func TestDisconnectIsNoCancel(t *testing.T) {
	a := scripted(t)
	s, address := listen(t, 0)
	link, cut := join(t, s, address, a, 0)
	req := launch(t, link, "sleep", "1")
	events, err := link.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	if e := <-events; e.Source != 1 {
		t.Fatalf("%+v", e)
	}
	cut()
	for range events { // It closes instead of hanging.
	}
	<-link.Done()
	if err := <-s.ended; err == nil {
		t.Error("the cut stream ended without an error")
	}
	if _, err := link.Attempt(t.Context(), req.Run, req.Attempt); !domain.Is(err, domain.BackendUnavailable) {
		t.Errorf("a call on a lost link: %v", err)
	}
	if h, _ := link.Health(t.Context()); h.State != domain.Unavailable {
		t.Errorf("health of a lost link: %+v", h)
	}
	link, _ = join(t, s, address, a, 0)
	events, err = link.Events(t.Context(), req.Run, req.Attempt, 3)
	if err != nil {
		t.Fatal(err)
	}
	e, more := <-events
	if e.Kind != domain.ProcessExited || e.Exit.Result() != domain.Succeeded || !more || e.Source != 3 {
		t.Errorf("%+v", e)
	}
	if n := a.Starts()[req.Attempt]; n != 1 {
		t.Errorf("started %d times", n)
	}
}

func TestSilenceEndsTheLink(t *testing.T) {
	s, address := listen(t, 300*time.Millisecond)
	lively, _ := join(t, s, address, scripted(t), 50*time.Millisecond)
	silent, _ := join(t, s, address, scripted(t), time.Hour)
	select {
	case <-silent.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("a silent worker stays connected")
	}
	select {
	case <-lively.Done():
		t.Error("a worker that sends heartbeats was cut off")
	case <-time.After(500 * time.Millisecond):
	}
}

// What a worker must not send ends its stream.
func TestRulesOfTheStream(t *testing.T) {
	report := &runtimev1.Hello{JournalId: "j", Capabilities: nil}
	for name, messages := range map[string][]*runtimev1.WorkerMessage{
		"no hello":     {{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Heartbeat{}}},
		"wrong number": {{StreamSeq: 2, Body: &runtimev1.WorkerMessage_Hello{Hello: report}}},
		"no report":    {{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: report}}},
	} {
		s, address := listen(t, 0)
		stream, _, err := Dial(t.Context(), address, "x")
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range messages {
			if err := stream.Send(m); err != nil {
				t.Fatal(err)
			}
		}
		if err := <-s.ended; !domain.Is(err, domain.Invalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	s, address := listen(t, 0)
	good, err := scripted(t).Register(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	for name, second := range map[string]*runtimev1.WorkerMessage{
		"a gap":        {StreamSeq: 3, Body: &runtimev1.WorkerMessage_Heartbeat{}},
		"a replay":     {StreamSeq: 1, Body: &runtimev1.WorkerMessage_Heartbeat{}},
		"second hello": {StreamSeq: 2, Body: &runtimev1.WorkerMessage_Hello{Hello: report}},
	} {
		stream, _, _ := Dial(t.Context(), address, "x")
		stream.Send(&runtimev1.WorkerMessage{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: hello(good)}})
		stream.Send(second)
		if err := <-s.ended; !domain.Is(err, domain.Invalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestLoopbackOnly(t *testing.T) {
	for _, good := range []string{"http://127.0.0.1:8080", "http://[::1]:8080/"} {
		if err := Loopback(good); err != nil {
			t.Errorf("%s: %v", good, err)
		}
	}
	for _, bad := range []string{"", "https://127.0.0.1:1", "http://localhost:1", "http://10.0.0.1:1", "http://0.0.0.0:1", "http://127.0.0.1",
		"http://a:b@127.0.0.1:1", "http://127.0.0.1:1/x", "http://127.0.0.1.example.com:1"} {
		if Loopback(bad) == nil {
			t.Errorf("%q is accepted", bad)
		}
	}
}

func TestNothingIsLeftRunning(t *testing.T) {
	before := runtime.NumGoroutine()
	s, address := listen(t, 0)
	link, cut := join(t, s, address, scripted(t), 0)
	req := launch(t, link, "true")
	if events, err := link.Events(t.Context(), req.Run, req.Attempt, 1); err == nil {
		<-events // And never read on.
	}
	cut()
	<-link.Done()
	for range 100 {
		if runtime.NumGoroutine() <= before+4 { // The server and its connection.
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Errorf("%d goroutines, %d before", runtime.NumGoroutine(), before)
}
