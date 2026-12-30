// Package auth says who is calling the broker. Services show a token of the identity provider
// (4A-F17). Workers show a development credential, on loopback only, until 4D enrolls them.
package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/golang-jwt/jwt/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// Audience is the one that a token for the broker names.
const Audience = "forge-runtime"

const (
	skew    = time.Minute
	longest = 8192
)

// Permission is what a service may do. A service has none that its entry does not list.
type Permission string

const (
	Read            Permission = "runtime.read"
	ReadOutput      Permission = "runtime.output.read"
	Execute         Permission = "runtime.run.execute"
	ManageWorkspace Permission = "runtime.workspace.manage"
	ReadFiles       Permission = "runtime.file.read"
	WriteFiles      Permission = "runtime.file.write"
	AuthorizeRoot   Permission = "runtime.root.authorize"
	Hold            Permission = "runtime.workspace.hold"
	Settle          Permission = "runtime.run.settle"
)

var permissions = []Permission{Read, ReadOutput, Execute, ManageWorkspace, ReadFiles, WriteFiles, AuthorizeRoot, Hold, Settle}

// Caller is an authenticated service.
type Caller struct {
	Service, Tenant string
	Permissions     []Permission
}

// May says whether the caller has a permission.
func (c Caller) May(p Permission) bool { return slices.Contains(c.Permissions, p) }

// Worker is an authenticated worker. What it hosts comes from here and never from its messages.
type Worker struct {
	Tenant, Name string
	Kind         domain.Kind
}

// Directory is the development file that says which services and workers there are. Phase 5A and 4D
// replace it.
type Directory struct {
	Services []struct {
		Client      string       `json:"client_id"`
		Service     string       `json:"service_id"`
		Tenant      string       `json:"tenant_id"`
		Permissions []Permission `json:"permissions"`
	} `json:"services"`
	Workers []struct {
		// Digest is the SHA-256 of the credential. The credential itself is not in the file.
		Digest string      `json:"credential_sha256"`
		Tenant string      `json:"tenant_id"`
		Name   string      `json:"backend_name"`
		Kind   domain.Kind `json:"backend_kind"`
	} `json:"workers"`
}

// Authenticator checks tokens and credentials.
type Authenticator struct {
	issuer   string
	keys     *Keys
	now      func() time.Time
	services map[string]Caller
	workers  map[string]Worker
}

var (
	backendName = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	hexDigest   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// New reads the directory, which is accepted in dev and test only.
func New(stage devfile.Stage, issuer string, keys *Keys, directory string) (*Authenticator, error) {
	if err := devfile.Allowed(stage); err != nil {
		return nil, err
	}
	var d Directory
	if err := devfile.Read(directory, &d); err != nil {
		return nil, err
	}
	return build(issuer, keys, d)
}

func build(issuer string, keys *Keys, d Directory) (*Authenticator, error) {
	if issuer == "" {
		return nil, errors.New("an issuer is needed")
	}
	a := &Authenticator{issuer: issuer, keys: keys, now: time.Now, services: map[string]Caller{}, workers: map[string]Worker{}}
	for _, s := range d.Services {
		_, err1 := domain.ParseID(domain.Service, s.Service)
		_, err2 := domain.ParseID(domain.Tenant, s.Tenant)
		if _, twice := a.services[s.Client]; err1 != nil || err2 != nil || s.Client == "" || twice {
			return nil, fmt.Errorf("the entry of service %q is not valid", s.Client)
		}
		for _, p := range s.Permissions {
			if !slices.Contains(permissions, p) {
				return nil, fmt.Errorf("service %q has an unknown permission %q", s.Client, p)
			}
		}
		a.services[s.Client] = Caller{Service: s.Service, Tenant: s.Tenant, Permissions: s.Permissions}
	}
	// The other kinds come with 4C and 4D, which also verify what they claim.
	kinds := []domain.Kind{domain.Local, domain.Fake}
	for _, w := range d.Workers {
		_, err := domain.ParseID(domain.Tenant, w.Tenant)
		if _, twice := a.workers[w.Digest]; err != nil || twice || !hexDigest.MatchString(w.Digest) ||
			!backendName.MatchString(w.Name) || !slices.Contains(kinds, w.Kind) {
			return nil, fmt.Errorf("the entry of worker %q is not valid", w.Name)
		}
		a.workers[w.Digest] = Worker{Tenant: w.Tenant, Name: w.Name, Kind: w.Kind}
	}
	return a, nil
}

// refused does not say why. The reason is of no use to an honest caller.
func refused() error {
	return domain.Errorf(domain.Unauthenticated, "the credentials are missing or not valid")
}

func bearer(header string) (string, bool) {
	scheme, token, ok := strings.Cut(header, " ")
	return token, ok && strings.EqualFold(scheme, "Bearer") && token != "" && len(token) <= longest
}

// text is a claim that is a name. Its length is that of JavaScript, as in 3B.
func text(claim any) string {
	s, _ := claim.(string)
	if len(utf16.Encode([]rune(s))) > 255 {
		return ""
	}
	return s
}

// Caller checks the Authorization header of a service. It reads the claims as
// services/api-gateway/src/identity/tokens.ts does, and both are tested with the cases in
// packages/contracts/fixtures/runtime/service-tokens. A map keeps what a struct would lose: a claim of
// null is there, and the case of a name counts.
func (a *Authenticator) Caller(ctx context.Context, header string) (Caller, error) {
	token, ok := bearer(header)
	if !ok {
		return Caller{}, refused()
	}
	c := jwt.MapClaims{}
	parsed, err := jwt.ParseWithClaims(token, c, func(t *jwt.Token) (any, error) { return a.key(ctx, t) },
		jwt.WithValidMethods([]string{"RS256", "PS256", "ES256"}), jwt.WithIssuer(a.issuer), jwt.WithAudience(Audience),
		jwt.WithLeeway(skew), jwt.WithTimeFunc(a.now), jwt.WithExpirationRequired(), jwt.WithIssuedAt(), jwt.WithStrictDecoding())
	if domain.Is(err, domain.DependencyUnavailable) {
		return Caller{}, domain.Errorf(domain.DependencyUnavailable, "the identity provider is not available")
	}
	if _, issued := c["iat"]; err != nil || !issued {
		return Caller{}, refused()
	}
	// It has to say that it is an access token. ID tokens are signed with the same keys.
	header, _ = parsed.Header["typ"].(string)
	header = strings.ToLower(header)
	typ, typed := c["typ"]
	_, nonce := c["nonce"]
	_, events := c["events"]
	marked := !typed && (header == "at+jwt" || header == "application/at+jwt")
	if typ != "Bearer" && !marked || nonce || events {
		return Caller{}, refused()
	}
	client := text(c["azp"])
	if client == "" {
		client = text(c["client_id"])
	}
	if stated, there := c["client_id"]; text(c["sub"]) == "" || client == "" || there && stated != client {
		return Caller{}, refused()
	}
	caller, ok := a.services[client]
	if !ok {
		return Caller{}, domain.Errorf(domain.Forbidden, "this service may not use the runtime")
	}
	return caller, nil
}

func (a *Authenticator) key(ctx context.Context, t *jwt.Token) (any, error) {
	id, _ := t.Header["kid"].(string)
	if _, critical := t.Header["crit"]; id == "" || critical {
		return nil, errors.New("not an acceptable header")
	}
	k, err := a.keys.find(ctx, id)
	if err != nil {
		return nil, err
	}
	algorithm := t.Method.Alg()
	if k.algorithm != "" && k.algorithm != algorithm {
		return nil, errors.New("the key is for another algorithm")
	}
	_, isRSA := k.public.(*rsa.PublicKey)
	_, isEC := k.public.(*ecdsa.PublicKey)
	if algorithm == "ES256" && !isEC || algorithm != "ES256" && !isRSA {
		return nil, errors.New("the key is of another kind")
	}
	return k.public, nil
}

// Worker checks the Authorization header of a worker.
func (a *Authenticator) Worker(header string) (Worker, error) {
	credential, ok := bearer(header)
	if !ok {
		return Worker{}, refused()
	}
	// The credential is random and long, and only its digest is compared.
	sum := sha256.Sum256([]byte(credential))
	w, ok := a.workers[hex.EncodeToString(sum[:])]
	if !ok {
		return Worker{}, refused()
	}
	return w, nil
}
