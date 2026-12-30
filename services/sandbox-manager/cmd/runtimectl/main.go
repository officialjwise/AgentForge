// runtimectl is the development command line of ForgeRuntime.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/durationpb"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/backendtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	runtimev1 "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1"
	rpc "github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/wire"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workerlink"
)

const usage = `usage: runtimectl COMMAND [flags]

  backends list
  roots authorize   -backend ID -root PATH -decision ID
  workspaces create -project ID [-backend ID] [-authorization ID] [-trust trusted|untrusted] [-ttl 30m] -decision ID -key KEY
  workspaces destroy -workspace ID
  workspaces cleanup -workspace ID
  runs hash         -spec FILE
  runs create       -spec FILE [-input FILE] -decision ID -key KEY
  runs get          -run ID
  runs cancel       -run ID [-mode graceful|terminate]
  runs settle-hash  -run ID -statement process_ended|machine_restarted|machine_gone -reason TEXT
  runs settle       -run ID -attempt ID -statement ... -reason TEXT -seen-seq N [-seen-cleanup ID] -decision ID
  runs cleanup      -run ID
  runs events       -run ID [-from N] [-follow]
  runs output       -run ID [-stream stdout|stderr] [-from BYTE] [-follow]
  contract-test     -backend fake|local [-root PATH]

RUNTIME_ADDRESS is the broker (http://127.0.0.1:7410), RUNTIME_TOKEN the token of a service.
"runs output" shows what the program wrote. Known secrets are taken out, and it may still hold others.
A trusted local backend has no isolation`

func main() {
	supervisor.Handle() // This program is also the supervisor of its runs.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "runtimectl:", err)
		os.Exit(1)
	}
}

type command struct {
	out    io.Writer
	client rpc.CallerServiceClient
	token  string
}

// request adds the token.
func request[T any](c command, m *T) *connect.Request[T] {
	r := connect.NewRequest(m)
	r.Header().Set("Authorization", "Bearer "+c.token)
	return r
}

func (c command) show(m proto.Message) error {
	text, err := protojson.MarshalOptions{UseProtoNames: true}.Marshal(m)
	if err == nil {
		_, err = fmt.Fprintln(c.out, string(text))
	}
	return err
}

// done prints an answer, or what the broker said against it.
func done[T any, M interface {
	*T
	proto.Message
}](c command, r *connect.Response[T], err error) error {
	if err != nil {
		return said(err)
	}
	return c.show(M(r.Msg))
}

func said(err error) error {
	var refusal *connect.Error
	if errors.As(err, &refusal) {
		for _, d := range refusal.Details() {
			if v, err := d.Value(); err == nil {
				if detail, ok := v.(*runtimev1.RuntimeErrorDetail); ok {
					return fmt.Errorf("%s: %s (%s)", detail.Reason, refusal.Message(), detail.CorrelationId)
				}
			}
		}
	}
	return err
}

func run(ctx context.Context, args []string, env func(string) string, out io.Writer) error {
	if len(args) == 0 {
		return errors.New(usage)
	}
	name, rest := args[0], args[1:]
	if name != "contract-test" && len(rest) > 0 {
		name, rest = name+" "+rest[0], rest[1:]
	}
	f := flag.NewFlagSet(name, flag.ContinueOnError)
	f.SetOutput(io.Discard)
	kind := f.String("backend", "", "")
	root := f.String("root", "", "")
	authorization := f.String("authorization", "", "")
	decision := f.String("decision", "", "")
	project := f.String("project", "", "")
	trust := f.String("trust", "trusted", "")
	ttl := f.Duration("ttl", 30*time.Minute, "")
	key := f.String("key", "", "")
	workspace := f.String("workspace", "", "")
	file := f.String("spec", "", "")
	from := f.String("input", "", "")
	id := f.String("run", "", "")
	mode := f.String("mode", "graceful", "")
	which := f.String("stream", "stdout", "")
	first := f.Uint64("from", 0, "")
	follow := f.Bool("follow", false, "")
	attempt := f.String("attempt", "", "")
	stated := f.String("statement", "", "")
	why := f.String("reason", "", "")
	seen := f.Uint64("seen-seq", 0, "")
	report := f.String("seen-cleanup", "", "")
	if err := f.Parse(rest); err != nil || f.NArg() > 0 {
		return errors.New(usage)
	}
	if name == "contract-test" {
		return contract(ctx, domain.Kind(*kind), *root, out)
	}
	if name == "runs hash" {
		spec, err := read(*file)
		if err != nil {
			return err
		}
		hash, err := spec.Hash()
		if err == nil {
			_, err = fmt.Fprintln(out, hash)
		}
		return err
	}
	address := env("RUNTIME_ADDRESS")
	if address == "" {
		address = "http://127.0.0.1:7410"
	}
	if err := workerlink.Loopback(address); err != nil {
		return err
	}
	c := command{out, rpc.NewCallerServiceClient(workerlink.HTTPClient(), address, connect.WithGRPC()), env("RUNTIME_TOKEN")}
	switch name {
	case "backends list":
		r, err := c.client.ListBackends(ctx, request(c, &runtimev1.ListBackendsRequest{}))
		return done(c, r, err)
	case "roots authorize":
		r, err := c.client.AuthorizeLocalRoot(ctx, request(c, &runtimev1.AuthorizeLocalRootRequest{BackendId: *kind, RootPath: *root, DecisionRef: *decision}))
		return done(c, r, err)
	case "workspaces create":
		r, err := c.client.CreateWorkspace(ctx, request(c, &runtimev1.CreateWorkspaceRequest{
			IdempotencyKey: *key, DecisionRef: *decision, Spec: &runtimev1.WorkspaceSpec{
				ProjectId: *project, BackendId: *kind, LocalAuthorizationId: *authorization, IdleTtl: durationpb.New(*ttl),
				Trust: wire.Enum[runtimev1.Trust](runtimev1.Trust_value, "TRUST", *trust),
			},
		}))
		return done(c, r, err)
	case "workspaces destroy":
		r, err := c.client.DestroyWorkspace(ctx, request(c, &runtimev1.DestroyWorkspaceRequest{WorkspaceId: *workspace}))
		return done(c, r, err)
	case "runs create":
		spec, err := read(*file)
		if err != nil {
			return err
		}
		var input []byte
		if *from != "" {
			if input, err = os.ReadFile(*from); err != nil {
				return err
			}
		}
		if err := spec.Command.CheckInput(input); err != nil {
			return err
		}
		r, err := c.client.CreateRun(ctx, request(c, &runtimev1.CreateRunRequest{
			IdempotencyKey: *key, DecisionRef: *decision, Spec: wire.RunSpec(spec), Input: input,
		}))
		return done(c, r, err)
	case "runs get":
		r, err := c.client.GetRun(ctx, request(c, &runtimev1.GetRunRequest{RunId: *id}))
		return done(c, r, err)
	case "runs cancel":
		r, err := c.client.CancelRun(ctx, request(c, &runtimev1.CancelRunRequest{
			RunId: *id, Mode: wire.Enum[runtimev1.CancelMode](runtimev1.CancelMode_value, "CANCEL_MODE", *mode),
		}))
		return done(c, r, err)
	case "runs settle-hash":
		return settlement(ctx, c, *id, domain.Statement(*stated), *why)
	case "runs settle":
		r, err := c.client.SettleRun(ctx, request(c, &runtimev1.SettleRunRequest{
			RunId: *id, AttemptId: *attempt, Reason: *why, SeenSeq: *seen, SeenCleanupId: *report, DecisionRef: *decision,
			Statement: wire.Enum[runtimev1.SettlementStatement](runtimev1.SettlementStatement_value, "SETTLEMENT_STATEMENT", *stated),
		}))
		return done(c, r, err)
	case "runs cleanup", "workspaces cleanup":
		scope := *id
		if name == "workspaces cleanup" {
			scope = *workspace
		}
		r, err := c.client.GetCleanupReport(ctx, request(c, &runtimev1.GetCleanupReportRequest{ScopeId: scope}))
		return done(c, r, err)
	case "runs output":
		return output(ctx, c, &runtimev1.StreamRunOutputRequest{
			RunId: *id, FromByte: *first, NoFollow: !*follow,
			Stream: wire.Enum[runtimev1.OutputRecorded_Stream](runtimev1.OutputRecorded_Stream_value, "STREAM", *which),
		})
	case "runs events":
		stream, err := c.client.StreamRunEvents(ctx, request(c, &runtimev1.StreamRunEventsRequest{RunId: *id, FromSeq: *first, NoFollow: !*follow}))
		if err != nil {
			return said(err)
		}
		defer stream.Close()
		for stream.Receive() {
			if err := c.show(stream.Msg()); err != nil {
				return err
			}
		}
		if err := stream.Err(); err != nil {
			return said(err)
		}
		return nil
	}
	return errors.New(usage)
}

// settlement prints what a decision to settle a run has to be bound to, by what is known now.
func settlement(ctx context.Context, c command, run string, s domain.Statement, reason string) error {
	if err := s.Valid(); err != nil {
		return err
	}
	r, err := c.client.GetRun(ctx, request(c, &runtimev1.GetRunRequest{RunId: run}))
	if err != nil {
		return said(err)
	}
	attempts := r.Msg.Attempts
	if len(attempts) == 0 {
		return errors.New("the run has no attempt")
	}
	report := ""
	last, err := c.client.GetCleanupReport(ctx, request(c, &runtimev1.GetCleanupReportRequest{ScopeId: run}))
	switch {
	case err == nil:
		report = last.Msg.CleanupId
	case connect.CodeOf(err) != connect.CodeNotFound:
		return said(err)
	}
	attempt := attempts[len(attempts)-1].AttemptId
	hash, err := policy.SettlementHash(run, attempt, s, reason, r.Msg.LastSeq, report)
	if err == nil {
		_, err = fmt.Fprintf(c.out, "attempt %s\nseen-seq %d\nseen-cleanup %s\nhash %s\n", attempt, r.Msg.LastSeq, report, hash)
	}
	return err
}

// output writes what a program wrote, byte for byte. If some of it is missing, the command fails after
// writing the rest.
func output(ctx context.Context, c command, q *runtimev1.StreamRunOutputRequest) error {
	stream, err := c.client.StreamRunOutput(ctx, request(c, q))
	if err != nil {
		return said(err)
	}
	defer stream.Close()
	var incomplete []error
	for stream.Receive() {
		m := stream.Msg()
		if _, err := c.out.Write(m.Content); err != nil {
			return err
		}
		end := m.ByteOffset + uint64(len(m.Content))
		if m.MissingBytes > 0 {
			incomplete = append(incomplete, fmt.Errorf("%d bytes from byte %d on are missing", m.MissingBytes, m.ByteOffset))
		}
		if m.Truncated {
			incomplete = append(incomplete, fmt.Errorf("a limit was reached at byte %d, and the rest was not kept", end+m.MissingBytes))
		}
	}
	if err := stream.Err(); err != nil {
		return said(err)
	}
	return errors.Join(incomplete...)
}

// read reads a run spec in the form that is hashed.
func read(path string) (domain.RunSpec, error) {
	content, err := os.ReadFile(path)
	if err != nil {
		return domain.RunSpec{}, err
	}
	return domain.ParseRunSpec(content)
}

// contract runs the contract suite against a backend in this process.
func contract(ctx context.Context, kind domain.Kind, root string, out io.Writer) error {
	state, err := os.MkdirTemp("", "runtimectl-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(state)
	var h backendtest.Harness
	switch kind {
	case domain.Fake:
		a, err := fake.New(state, fake.Report(domain.TrustedLocalNone))
		if err != nil {
			return err
		}
		defer a.Close()
		h.Adapter = a
	case domain.Local:
		if root == "" {
			return errors.New("the local backend needs -root, an existing directory for test workspaces. There is no default")
		}
		if root, err = filepath.EvalSymlinks(root); err != nil {
			return err
		}
		a, err := local.New(local.Config{Stage: "test", State: state, Roots: []string{root}, Build: "runtimectl"})
		if err != nil {
			return err
		}
		defer a.Close()
		h.Adapter, h.LocalRoot = a, root
	default:
		return errors.New("-backend is fake or local")
	}
	failed, began := 0, time.Now()
	for _, c := range backendtest.Cases() {
		result := "PASS"
		if err := backendtest.Run(ctx, h, c); err != nil {
			failed++
			result = "FAIL " + err.Error()
		}
		fmt.Fprintf(out, "%-40s %s\n", c.Name, result)
	}
	fmt.Fprintf(out, "%d failed, %.1f s, backend %s (no isolation)\n", failed, time.Since(began).Seconds(), kind)
	if failed > 0 {
		return errors.New("the backend does not keep the contract")
	}
	return nil
}
