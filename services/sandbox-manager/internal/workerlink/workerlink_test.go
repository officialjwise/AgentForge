package workerlink

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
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
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// This test program is also the supervisor of what it starts.
func TestMain(m *testing.M) {
	supervisor.Handle()
	os.Exit(m.Run())
}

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
	here, err := local.New(local.Config{Stage: "test", State: t.TempDir(), Roots: []string{root}, Build: "test"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { here.Close() })
	for name, h := range map[string]backendtest.Harness{"fake": {Adapter: scripted(t)}, "local": {Adapter: here, LocalRoot: root}} {
		s, address := listen(t, 0)
		direct, err := h.Adapter.Register(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		h.Adapter, _ = join(t, s, address, h.Adapter, 0)
		if r, err := h.Adapter.Register(t.Context()); err != nil || r.JournalID != direct.JournalID || r.BootID != direct.BootID || r.BootID == "" {
			t.Errorf("%s says it is %+v, the link says %+v, %v", name, direct, r, err)
		}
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
	const lines = 1500 // Several times the window.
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

// line is a stream without a network. The test is the broker.
type line struct {
	commands chan *runtimev1.BrokerCommand
	messages chan *runtimev1.WorkerMessage
}

func (l line) Send(m *runtimev1.WorkerMessage) error {
	l.messages <- m
	return nil
}

func (l line) Receive() (*runtimev1.BrokerCommand, error) {
	if c := <-l.commands; c != nil {
		return c, nil
	}
	return nil, io.EOF
}

// A worker sends only as many events as the broker has room for, and none after a stop.
func TestWindow(t *testing.T) {
	const last = 1003 // The lines, and the three other events.
	a := scripted(t)
	req := launch(t, a, fake.Chatty, "1000")
	all, err := a.Events(t.Context(), req.Run, req.Attempt, 1)
	if err != nil {
		t.Fatal(err)
	}
	for range all { // From now on every event is there, so nothing but the window holds one back.
	}
	l := line{make(chan *runtimev1.BrokerCommand, 10), make(chan *runtimev1.WorkerMessage, 2*last)}
	ended := make(chan error, 1)
	go func() { ended <- Serve(t.Context(), l, a, time.Hour) }()
	next := func(wait time.Duration) *runtimev1.WorkerMessage {
		for {
			select {
			case m := <-l.messages:
				if m.GetAttemptEvents() != nil || m.GetResult() != nil {
					return m
				}
			case <-time.After(wait):
				return nil
			}
		}
	}
	subscribe := func(id string, from uint64) domain.Code {
		t.Helper()
		l.commands <- &runtimev1.BrokerCommand{CommandId: id, Body: &runtimev1.BrokerCommand_SubscribeAttempt{
			SubscribeAttempt: &runtimev1.SubscribeAttempt{RunId: req.Run, AttemptId: req.Attempt, FromSourceSeq: from, SubscriptionId: id},
		}}
		m := next(10 * time.Second).GetResult()
		if m == nil {
			t.Fatalf("%s: no answer before the events", id)
		}
		return domain.Code(m.Error.GetReason())
	}
	confirm := func(id string, source uint64, stop bool) {
		l.commands <- &runtimev1.BrokerCommand{Body: &runtimev1.BrokerCommand_ConfirmEvents{
			ConfirmEvents: &runtimev1.ConfirmEvents{SubscriptionId: id, SourceSeq: source, Stop: stop},
		}}
	}
	// come reads the events from one number to another. After that there must be silence.
	come := func(id string, first, end uint64) {
		t.Helper()
		for n := first; n <= end; n++ {
			e := next(10 * time.Second).GetAttemptEvents()
			if e == nil || e.SubscriptionId != id || len(e.Events) != 1 || e.Events[0].SourceSeq != n {
				t.Fatalf("%s: %v instead of number %d", id, e, n)
			}
		}
	}
	silence := func(when string) {
		t.Helper()
		if m := next(200 * time.Millisecond); m != nil {
			t.Fatalf("%s: %v", when, m)
		}
	}

	if code := subscribe("one", 1); code != "" {
		t.Fatal(code)
	}
	come("one", 1, Window)
	silence("nothing is confirmed")
	confirm("one", 10, false)
	come("one", Window+1, Window+10)
	silence("10 are confirmed")
	confirm("one", 5, false)
	confirm("nobody", 500, false)
	silence("a confirmation goes back, another is for nobody")
	if code := subscribe("one", 1); code != domain.Conflict {
		t.Errorf("a second subscription with the same name: %q", code)
	}
	confirm("one", 0, true)
	confirm("one", 500, false)
	silence("it was stopped")
	if code := subscribe("two", last-20); code != "" {
		t.Fatal(code)
	}
	come("two", last-20, last)
	if e := next(10 * time.Second).GetAttemptEvents(); e == nil || !e.End {
		t.Errorf("%v instead of the end", e)
	}
	close(l.commands)
	if err := <-ended; err != io.EOF {
		t.Error(err)
	}
}

// A worker that sends more than it may is cut off, however slow the reader is.
func TestTooManyEvents(t *testing.T) {
	count := func(n int, number func(int) uint64) (all []uint64) {
		for i := range n {
			all = append(all, number(i))
		}
		return all
	}
	for name, numbers := range map[string][]uint64{
		"one too many":  count(Window+1, func(i int) uint64 { return uint64(i) + 1 }),
		"far ahead":     {1, 1 << 40},
		"the same ones": count(2*Window, func(int) uint64 { return 1 }),
	} {
		s, address := listen(t, 0)
		good, err := scripted(t).Register(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		stream, _, err := Dial(t.Context(), address, "x")
		if err != nil {
			t.Fatal(err)
		}
		stream.Send(&runtimev1.WorkerMessage{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: hello(good)}})
		link := <-s.links
		go link.Events(t.Context(), domain.NewID(domain.Run), domain.NewID(domain.Attempt), 1) // Nobody reads them.
		command, err := stream.Receive()
		if err != nil {
			t.Fatal(err)
		}
		stream.Send(&runtimev1.WorkerMessage{StreamSeq: 2, Body: &runtimev1.WorkerMessage_Result{
			Result: &runtimev1.CommandResult{CommandId: command.CommandId},
		}})
		for i, n := range numbers {
			e := wire.Event(domain.AttemptEvent{Source: n, Kind: domain.Prepared, OccurredAt: time.Now()})
			stream.Send(&runtimev1.WorkerMessage{StreamSeq: uint64(i) + 3, Body: &runtimev1.WorkerMessage_AttemptEvents{
				AttemptEvents: &runtimev1.AttemptEvents{
					SubscriptionId: command.GetSubscribeAttempt().GetSubscriptionId(), Events: []*runtimev1.AttemptEvent{e},
				},
			}})
		}
		select {
		case err := <-s.ended:
			if !domain.Is(err, domain.Invalid) {
				t.Errorf("%s: %v", name, err)
			}
		case <-time.After(10 * time.Second):
			t.Errorf("%s: the worker stays connected", name)
		}
	}
}

// stuck is a backend whose file calls wait, as on a disk that does not answer.
type stuck struct {
	backend.Adapter
	on chan struct{}
}

type stuckFiles struct {
	backend.Files
	on chan struct{}
}

func (s stuck) Files(workspace string) (backend.Files, error) {
	f, err := s.Adapter.Files(workspace)
	return stuckFiles{f, s.on}, err
}

func (f stuckFiles) Stat(ctx context.Context, path string, withHash bool) (workspacefs.Info, error) {
	<-f.on
	return f.Files.Stat(ctx, path, withHash)
}

// However many calls work with files, a stop reaches its run.
func TestStopPassesFileCalls(t *testing.T) {
	a := stuck{scripted(t), make(chan struct{})}
	s, address := listen(t, 0)
	link, _ := join(t, s, address, a, 0)
	stat := func(ctx context.Context, workspace string) error {
		f, err := link.Files(workspace)
		if err == nil {
			_, err = f.Stat(ctx, "", false)
		}
		return err
	}
	stop := func(req domain.StartRequest) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		if err := link.CancelRun(ctx, domain.CancelRequest{Run: req.Run, Attempt: req.Attempt, Token: 1, Mode: domain.Terminate}); err != nil {
			t.Fatalf("the stop waits for the files: %v", err)
		}
	}
	first, second := launch(t, link, "sleep", "300"), launch(t, link, "sleep", "300")

	// More than there are places. The rest waits at the broker and is served later.
	const calls = parallel + 10
	answers := make(chan error, calls)
	impatient, leave := context.WithCancel(t.Context())
	for range calls {
		go func() { answers <- stat(t.Context(), first.Spec.WorkspaceID) }()
	}
	time.Sleep(200 * time.Millisecond)
	stop(first)
	for range calls {
		a.on <- struct{}{}
	}
	for range calls {
		if err := <-answers; err != nil {
			t.Errorf("a call that waited: %v", err)
		}
	}

	// The callers give up, and the worker is still at it.
	for range parallel {
		go func() { answers <- stat(impatient, first.Spec.WorkspaceID) }()
	}
	time.Sleep(200 * time.Millisecond)
	leave()
	for range parallel {
		<-answers
	}
	if err := stat(t.Context(), second.Spec.WorkspaceID); !domain.Is(err, domain.BackendUnavailable) {
		t.Errorf("a call that the worker has no place for: %v", err)
	}
	stop(second)
	close(a.on)
	for _, req := range []domain.StartRequest{first, second} {
		events, err := link.Events(t.Context(), req.Run, req.Attempt, 1)
		if err != nil {
			t.Fatal(err)
		}
		var last domain.AttemptEvent
		for last = range events {
		}
		if last.Exit == nil || last.Exit.Result() != domain.Killed {
			t.Errorf("%+v", last)
		}
	}
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if err := stat(t.Context(), second.Spec.WorkspaceID); err == nil {
			break
		} else if time.Now().After(end) {
			t.Fatalf("no place is free again: %v", err)
		}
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
	long := &runtimev1.Hello{JournalId: "j", Capabilities: wire.Report(fake.Report(domain.TrustedLocalNone)), BootId: strings.Repeat("b", 65)}
	for name, messages := range map[string][]*runtimev1.WorkerMessage{
		"no hello":     {{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Heartbeat{}}},
		"wrong number": {{StreamSeq: 2, Body: &runtimev1.WorkerMessage_Hello{Hello: report}}},
		"no report":    {{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: report}}},
		"a long start": {{StreamSeq: 1, Body: &runtimev1.WorkerMessage_Hello{Hello: long}}},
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
