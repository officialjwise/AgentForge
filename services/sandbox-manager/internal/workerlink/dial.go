package workerlink

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"net/url"

	"connectrpc.com/connect"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/gen/forge/runtime/v1/runtimev1connect"
)

// HTTPClient speaks HTTP/2 without TLS, which 4A uses on loopback only. 4D brings mutual TLS.
func HTTPClient() *http.Client {
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	return &http.Client{
		Transport: &http.Transport{Protocols: protocols, DialContext: (&net.Dialer{}).DialContext},
		// A redirect would take the credential elsewhere.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// Loopback refuses an address that leaves this machine, since nothing protects the connection.
func Loopback(address string) error {
	refused := domain.Errorf(domain.Invalid, "without TLS only http://127.0.0.1:port or http://[::1]:port is allowed")
	u, err := url.Parse(address)
	if err != nil || u.Scheme != "http" || u.User != nil || u.Port() == "" || u.Path != "" && u.Path != "/" {
		return refused
	}
	if ip, err := netip.ParseAddr(u.Hostname()); err != nil || !ip.IsLoopback() {
		return refused
	}
	return nil
}

// Dial opens the stream of a worker.
func Dial(ctx context.Context, address, credential string) (WorkerStream, func() error, error) {
	if err := Loopback(address); err != nil {
		return nil, nil, err
	}
	client := runtimev1connect.NewWorkerServiceClient(HTTPClient(), address, connect.WithGRPC(), connect.WithReadMaxBytes(MaxMessage))
	stream := client.Connect(ctx)
	stream.RequestHeader().Set("Authorization", "Bearer "+credential)
	// A cancelled context ends an HTTP/2 stream only after its request body has ended, and that of a
	// worker never does by itself. Without this, Receive would wait for ever.
	release := context.AfterFunc(ctx, func() { stream.CloseRequest() })
	return stream, func() error {
		release()
		return stream.CloseRequest()
	}, nil
}
