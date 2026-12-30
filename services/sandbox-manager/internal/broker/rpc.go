package broker

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"runtime/debug"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	rpc "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workerlink"
)

// needs says which permission a call needs. A call that is not here is refused.
var needs = map[string]auth.Permission{
	rpc.CallerServiceListBackendsProcedure:             auth.Read,
	rpc.CallerServiceGetBackendProcedure:               auth.Read,
	rpc.CallerServiceAuthorizeLocalRootProcedure:       auth.AuthorizeRoot,
	rpc.CallerServiceRevokeLocalAuthorizationProcedure: auth.AuthorizeRoot,
	rpc.CallerServiceCreateWorkspaceProcedure:          auth.ManageWorkspace,
	rpc.CallerServiceGetWorkspaceProcedure:             auth.Read,
	rpc.CallerServiceDestroyWorkspaceProcedure:         auth.ManageWorkspace,
	rpc.CallerServiceQuarantineWorkspaceProcedure:      auth.Hold,
	rpc.CallerServiceReleaseWorkspaceProcedure:         auth.Hold,
	rpc.CallerServiceCreateRunProcedure:                auth.Execute,
	rpc.CallerServiceGetRunProcedure:                   auth.Read,
	rpc.CallerServiceCancelRunProcedure:                auth.Execute,
	rpc.CallerServiceResumeRunProcedure:                auth.Execute,
	rpc.CallerServiceSettleRunProcedure:                auth.Settle,
	rpc.CallerServiceStreamRunEventsProcedure:          auth.Read,
	rpc.CallerServiceStreamRunOutputProcedure:          auth.ReadOutput,
	rpc.CallerServiceListArtifactsProcedure:            auth.Read,
	rpc.CallerServiceGetCleanupReportProcedure:         auth.Read,
	rpc.CallerServiceReadFileProcedure:                 auth.ReadFiles,
	rpc.CallerServiceListFilesProcedure:                auth.ReadFiles,
	rpc.CallerServiceStatFileProcedure:                 auth.ReadFiles,
	rpc.CallerServiceCreateFileProcedure:               auth.WriteFiles,
	rpc.CallerServiceEditFileProcedure:                 auth.WriteFiles,
	rpc.CallerServiceDeleteFileProcedure:               auth.WriteFiles,
}

type contextKey struct{}

// call is what the interceptor learned about a request.
type call struct {
	auth.Caller
	correlation string
}

func from(ctx context.Context) call {
	c, _ := ctx.Value(contextKey{}).(call)
	return c
}

// status is the nearest status of gRPC. Clients use the code in the detail.
func status(code domain.Code) connect.Code {
	switch code {
	case domain.Invalid, domain.PathOutside, domain.SymlinkWriteDenied, domain.FileTooLarge:
		return connect.CodeInvalidArgument
	case domain.Unauthenticated:
		return connect.CodeUnauthenticated
	case domain.Forbidden, domain.PolicyDenied, domain.DecisionRequired, domain.LocalRootNotAuthorized:
		return connect.CodePermissionDenied
	case domain.NotFound:
		return connect.CodeNotFound
	case domain.Conflict, domain.KeyReused, domain.PathConflict:
		return connect.CodeAlreadyExists
	case domain.PreconditionFailed, domain.ExpectedHashMismatch, domain.AttemptSuperseded:
		return connect.CodeAborted
	case domain.CapabilityUnsatisfied, domain.IsolationRequired, domain.InvalidTransition, domain.WorkspaceNotReady, domain.OutcomeUnknown:
		return connect.CodeFailedPrecondition
	case domain.BackendUnavailable, domain.DependencyUnavailable:
		return connect.CodeUnavailable
	}
	return connect.CodeInternal
}

// interceptor authenticates every call, gives it an ID and turns errors into answers.
type interceptor struct {
	who *auth.Authenticator
	log *slog.Logger
}

func (i interceptor) begin(ctx context.Context, procedure string, header http.Header) (context.Context, call, error) {
	c := call{correlation: domain.NewID(domain.Request)}
	permission, ok := needs[procedure]
	if !ok {
		return ctx, c, domain.Errorf(domain.Forbidden, "this call is not available")
	}
	caller, err := i.who.Caller(ctx, header.Get("Authorization"))
	if err != nil {
		return ctx, c, err
	}
	c.Caller = caller
	if !caller.May(permission) {
		return ctx, c, domain.Errorf(domain.Forbidden, "this needs the permission %s", permission)
	}
	return context.WithValue(ctx, contextKey{}, c), c, nil
}

func (i interceptor) end(c call, procedure string, began time.Time, err error) error {
	entry := i.log.With("procedure", procedure, "correlation_id", c.correlation, "tenant_id", c.Tenant, "service_id", c.Service,
		"duration_ms", time.Since(began).Milliseconds())
	if err == nil {
		entry.Info("call")
		return nil
	}
	if errors.Is(err, context.Canceled) {
		entry.Info("call left by its caller")
		return connect.NewError(connect.CodeCanceled, errors.New("cancelled"))
	}
	return problem(entry, c.correlation, err)
}

// problem logs an error and makes the answer. The cause is only in the log.
func problem(entry *slog.Logger, correlation string, err error) error {
	var ready *connect.Error
	if errors.As(err, &ready) && len(ready.Details()) > 0 {
		return ready
	}
	detail := wire.Error(err)
	detail.CorrelationId = correlation
	code := domain.Code(detail.Reason)
	level := slog.LevelInfo
	if code == domain.Internal || code == domain.DependencyUnavailable {
		level = slog.LevelError
	}
	var refusal *domain.Error
	var cause error = err
	if errors.As(err, &refusal) {
		cause = refusal.Cause
	}
	entry.Log(context.Background(), level, "call refused", "code", code, "cause", cause)
	answer := connect.NewError(status(code), errors.New(detail.Metadata["message"]))
	if d, err := connect.NewErrorDetail(detail); err == nil {
		answer.AddDetail(d)
	}
	answer.Meta().Set("X-Request-Id", correlation)
	return answer
}

func caught(log *slog.Logger, err *error) {
	if p := recover(); p != nil {
		log.Error("panic", "value", p, "stack", string(debug.Stack()))
		*err = domain.Errorf(domain.Internal, "an internal error")
	}
}

func (i interceptor) WrapUnary(next connect.UnaryFunc) connect.UnaryFunc {
	return func(ctx context.Context, request connect.AnyRequest) (connect.AnyResponse, error) {
		began, procedure := time.Now(), request.Spec().Procedure
		ctx, c, err := i.begin(ctx, procedure, request.Header())
		var answer connect.AnyResponse
		if err == nil {
			err = wire.Known(request.Any().(proto.Message))
		}
		if err == nil {
			func() {
				defer caught(i.log, &err)
				answer, err = next(ctx, request)
			}()
		}
		if err := i.end(c, procedure, began, err); err != nil {
			return nil, err
		}
		answer.Header().Set("X-Request-Id", c.correlation)
		return answer, nil
	}
}

func (i interceptor) WrapStreamingHandler(next connect.StreamingHandlerFunc) connect.StreamingHandlerFunc {
	return func(ctx context.Context, conn connect.StreamingHandlerConn) (err error) {
		began, procedure := time.Now(), conn.Spec().Procedure
		ctx, c, err := i.begin(ctx, procedure, conn.RequestHeader())
		if err == nil {
			conn.ResponseHeader().Set("X-Request-Id", c.correlation)
			func() {
				defer caught(i.log, &err)
				err = next(ctx, conn)
			}()
		}
		return i.end(c, procedure, began, err)
	}
}

func (i interceptor) WrapStreamingClient(next connect.StreamingClientFunc) connect.StreamingClientFunc {
	return next
}

var traceparent = regexp.MustCompile(`^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`)

// origin takes over the caller's trace, or begins one if there is none that is valid (W3C Trace
// Context). The correlation ID is always the broker's own.
func origin(ctx context.Context, t *runtimev1.TraceContext) Origin {
	o := Origin{Correlation: from(ctx).correlation, Traceparent: t.GetTraceparent()}
	if !traceparent.MatchString(o.Traceparent) || strings.HasPrefix(o.Traceparent[3:], strings.Repeat("0", 32)) ||
		o.Traceparent[36:52] == strings.Repeat("0", 16) {
		b := make([]byte, 24)
		_, _ = rand.Read(b)
		o.Traceparent = "00-" + hex.EncodeToString(b[:16]) + "-" + hex.EncodeToString(b[16:]) + "-00"
	}
	return o
}

type controllerKey struct{}

// controlled lets a call limit how long its own answer may take.
func controlled(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), controllerKey{}, http.NewResponseController(w))))
	})
}

// within sends one message. A caller who does not take it in time loses the connection, so that nobody can
// hold on to it and to what is in memory for it.
func within(ctx context.Context, limit time.Duration, send func() error) error {
	control, ok := ctx.Value(controllerKey{}).(*http.ResponseController)
	if !ok {
		return domain.Errorf(domain.Internal, "the time for an answer cannot be limited")
	}
	began := time.Now()
	if err := control.SetWriteDeadline(began.Add(limit)); err != nil {
		return err
	}
	if err := send(); err != nil {
		if time.Since(began) >= limit { // This ends the context as well, so it is asked first.
			return domain.Errorf(domain.Invalid, "the caller reads too slowly").Because(err)
		}
		return errors.Join(ctx.Err(), err)
	}
	return control.SetWriteDeadline(time.Time{})
}

// Handler serves both services. Each has its own authentication, so a token of a service opens no
// worker stream and a worker's credential no call.
func Handler(b *Broker, who *auth.Authenticator, silence time.Duration) http.Handler {
	mux := http.NewServeMux()
	limit := connect.WithReadMaxBytes(workerlink.MaxMessage)
	path, calls := rpc.NewCallerServiceHandler(&callers{b: b}, limit, connect.WithInterceptors(interceptor{who, b.Log}))
	mux.Handle(path, controlled(calls))
	mux.Handle(rpc.NewWorkerServiceHandler(&workers{b, who, silence}, limit))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if b.Store.Ready(ctx) != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	return mux
}

type workers struct {
	b       *Broker
	who     *auth.Authenticator
	silence time.Duration
}

// Connect serves the stream of one worker until it ends.
func (s *workers) Connect(ctx context.Context, stream *connect.BidiStream[runtimev1.WorkerMessage, runtimev1.BrokerCommand]) (err error) {
	correlation := domain.NewID(domain.Request)
	entry := s.b.Log.With("procedure", "worker", "correlation_id", correlation)
	defer func() {
		if err != nil {
			err = problem(entry, correlation, err)
		}
	}()
	w, err := s.who.Worker(stream.RequestHeader().Get("Authorization"))
	if err != nil {
		return err
	}
	link, err := workerlink.Accept(stream, s.silence)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ended := make(chan error, 1)
	go func() { ended <- link.Serve(ctx) }()
	if _, err := s.b.Attach(ctx, w, link, link.Done()); err != nil {
		cancel()
		<-ended
		return err
	}
	select {
	case err = <-ended:
	case <-s.b.ctx.Done():
		cancel()
		<-ended
		err = domain.Errorf(domain.BackendUnavailable, "the broker is stopping")
	}
	return err
}
