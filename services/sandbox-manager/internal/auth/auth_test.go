package auth

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth/authtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

var (
	tenant  = domain.NewID(domain.Tenant)
	service = domain.NewID(domain.Service)
)

const credential = "a-synthetic-worker-credential-for-tests"

func directory() string {
	sum := sha256.Sum256([]byte(credential))
	return `{"services":[{"client_id":"harness","service_id":"` + service + `","tenant_id":"` + tenant + `","permissions":["runtime.read"]}],
 "workers":[{"credential_sha256":"` + hex.EncodeToString(sum[:]) + `","tenant_id":"` + tenant + `","backend_name":"mac","backend_kind":"local"}]}`
}

func create(t *testing.T, stage, content string) (*Authenticator, *authtest.Issuer, error) {
	t.Helper()
	i := authtest.New(t)
	path := filepath.Join(t.TempDir(), "directory.json")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	a, err := New(devfile.Stage(stage), i.URL, NewKeys(i.URL), path)
	return a, i, err
}

func TestCaller(t *testing.T) {
	a, i, err := create(t, "test", directory())
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	with := func(change func(jwt.MapClaims)) string {
		c := i.Claims("harness")
		change(c)
		return authtest.Sign(jwt.SigningMethodRS256, "rsa", i.RSA, nil, c)
	}
	set := func(name string, v any) string { return with(func(c jwt.MapClaims) { c[name] = v }) }
	without := func(name string) string { return with(func(c jwt.MapClaims) { delete(c, name) }) }
	good := i.Token("harness")
	parts := strings.Split(good, ".")
	stranger := authtest.New(t)
	public, _ := json.Marshal(i.RSA.PublicKey.N)
	for name, c := range map[string]struct {
		token string
		want  domain.Code
	}{
		"RS256":                   {good, ""},
		"PS256":                   {authtest.Sign(jwt.SigningMethodPS256, "rsa", i.RSA, nil, i.Claims("harness")), ""},
		"ES256":                   {authtest.Sign(jwt.SigningMethodES256, "ec", i.EC, nil, i.Claims("harness")), ""},
		"several audiences":       {set("aud", []string{"account", Audience}), ""},
		"marked in the header":    {authtest.Sign(jwt.SigningMethodRS256, "rsa", i.RSA, map[string]any{"typ": "at+jwt"}, func() jwt.MapClaims { c := i.Claims("harness"); delete(c, "typ"); return c }()), ""},
		"expired within the skew": {set("exp", now.Add(-30*time.Second).Unix()), ""},
		"RS384":                   {authtest.Sign(jwt.SigningMethodRS384, "rsa", i.RSA, nil, i.Claims("harness")), domain.Unauthenticated},
		"HMAC with a public key":  {authtest.Sign(jwt.SigningMethodHS256, "rsa", public, nil, i.Claims("harness")), domain.Unauthenticated},
		"no signature":            {authtest.Sign(jwt.SigningMethodNone, "rsa", jwt.UnsafeAllowNoneSignatureType, nil, i.Claims("harness")), domain.Unauthenticated},
		"another issuer's key":    {authtest.Sign(jwt.SigningMethodRS256, "rsa", stranger.RSA, nil, i.Claims("harness")), domain.Unauthenticated},
		"unknown key":             {authtest.Sign(jwt.SigningMethodRS256, "new", i.RSA, nil, i.Claims("harness")), domain.Unauthenticated},
		"encryption key":          {authtest.Sign(jwt.SigningMethodRS256, "encryption", i.RSA, nil, i.Claims("harness")), domain.Unauthenticated},
		"no key named":            {authtest.Sign(jwt.SigningMethodRS256, "rsa", i.RSA, map[string]any{"kid": nil}, i.Claims("harness")), domain.Unauthenticated},
		"critical header":         {authtest.Sign(jwt.SigningMethodRS256, "rsa", i.RSA, map[string]any{"crit": []string{"x"}}, i.Claims("harness")), domain.Unauthenticated},
		"changed claims":          {parts[0] + "." + strings.Split(set("azp", "admin"), ".")[1] + "." + parts[2], domain.Unauthenticated},
		"wrong audience":          {set("aud", "forge-api"), domain.Unauthenticated},
		"wrong issuer":            {set("iss", stranger.URL), domain.Unauthenticated},
		"expired":                 {set("exp", now.Add(-2*time.Minute).Unix()), domain.Unauthenticated},
		"never expires":           {without("exp"), domain.Unauthenticated},
		"not issued":              {without("iat"), domain.Unauthenticated},
		"issued in the future":    {set("iat", now.Add(5*time.Minute).Unix()), domain.Unauthenticated},
		"not valid yet":           {set("nbf", now.Add(5*time.Minute).Unix()), domain.Unauthenticated},
		"ID token":                {set("typ", "ID"), domain.Unauthenticated},
		"unmarked":                {without("typ"), domain.Unauthenticated},
		"with a nonce":            {set("nonce", "x"), domain.Unauthenticated},
		"logout token":            {set("events", map[string]any{}), domain.Unauthenticated},
		"no subject":              {without("sub"), domain.Unauthenticated},
		"no client":               {without("azp"), domain.Unauthenticated},
		"two clients":             {set("client_id", "admin"), domain.Unauthenticated},
		"too long":                {set("x", strings.Repeat("x", 9000)), domain.Unauthenticated},
		"empty":                   {"", domain.Unauthenticated},
		"a worker's credential":   {credential, domain.Unauthenticated},
		"client without entry":    {set("azp", "stranger"), domain.Forbidden},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := a.Caller(t.Context(), "Bearer "+c.token)
			if c.want == "" {
				if err != nil || got.Tenant != tenant || got.Service != service || !got.May(Read) || got.May(Execute) {
					t.Fatalf("%+v %v", got, err)
				}
				return
			}
			if domain.CodeOf(err) != c.want || got.Tenant != "" {
				t.Fatalf("%+v %v", got, err)
			}
		})
	}
	if _, err := a.Caller(t.Context(), "Basic "+good); domain.CodeOf(err) != domain.Unauthenticated {
		t.Error("another scheme was accepted")
	}
}

// Tokens with unknown keys cause one fetch per pause, and an outage does not end what works.
func TestKeys(t *testing.T) {
	i := authtest.New(t)
	k := NewKeys(i.URL)
	clock := time.Now()
	k.now = func() time.Time { return clock }
	find := func(id string) error { _, err := k.find(t.Context(), id); return err }
	i.Down.Store(true)
	if err := find("rsa"); domain.CodeOf(err) != domain.DependencyUnavailable {
		t.Fatal(err)
	}
	i.Down.Store(false)
	clock = clock.Add(retry)
	if err := find("rsa"); err != nil {
		t.Fatal(err)
	}
	before := i.Fetches.Load()
	for range 50 {
		if find("forged") == nil {
			t.Fatal("found a key that is not there")
		}
	}
	if n := i.Fetches.Load() - before; n != 1 {
		t.Errorf("%d fetches", n)
	}
	i.Down.Store(true)
	clock = clock.Add(fresh + time.Second)
	if err := find("rsa"); err != nil {
		t.Errorf("a short outage: %v", err)
	}
	clock = clock.Add(usable)
	if err := find("rsa"); domain.CodeOf(err) != domain.DependencyUnavailable {
		t.Errorf("a long outage: %v", err)
	}
	i.Down.Store(false)
	clock = clock.Add(pause)
	if err := find("rsa"); err != nil {
		t.Errorf("after the outage: %v", err)
	}
}

func TestOutageIsNoRefusal(t *testing.T) {
	a, i, err := create(t, "dev", directory())
	if err != nil {
		t.Fatal(err)
	}
	i.Down.Store(true)
	if _, err := a.Caller(t.Context(), "Bearer "+i.Token("harness")); domain.CodeOf(err) != domain.DependencyUnavailable {
		t.Error(err)
	}
}

func TestWorker(t *testing.T) {
	a, i, err := create(t, "test", directory())
	if err != nil {
		t.Fatal(err)
	}
	if w, err := a.Worker("Bearer " + credential); err != nil || w != (Worker{tenant, "mac", domain.Local}) {
		t.Errorf("%+v %v", w, err)
	}
	for _, header := range []string{"", credential, "Bearer ", "Bearer x", "Bearer " + i.Token("harness")} {
		if _, err := a.Worker(header); domain.CodeOf(err) != domain.Unauthenticated {
			t.Errorf("%q: %v", header, err)
		}
	}
}

func TestDirectory(t *testing.T) {
	good := directory()
	if _, _, err := create(t, "production", good); err == nil {
		t.Error("accepted in production")
	}
	for what, content := range map[string]string{
		"unknown permission": strings.Replace(good, "runtime.read", "runtime.everything", 1),
		"unknown field":      strings.Replace(good, `"services"`, `"admins":[],"services"`, 1),
		"no tenant":          strings.Replace(good, tenant, "", 1),
		"a later kind":       strings.Replace(good, `"local"`, `"managed_sandbox"`, 1),
		"a short digest":     strings.Replace(good, `"credential_sha256":"`, `"credential_sha256":"0`, 1),
	} {
		if _, _, err := create(t, "test", content); err == nil {
			t.Errorf("accepted: %s", what)
		}
	}
}

// The same cases are put to the control plane's own check in packages/contracts/test/service-tokens.test.ts.
// If Phase 3B changes what a token says, one of the two fails.
func TestSharedCases(t *testing.T) {
	content, err := os.ReadFile("../../../../packages/contracts/fixtures/runtime/service-tokens/cases.v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Now              int64
		Issuer, Audience string
		Good             jwt.MapClaims
		Cases            []struct {
			Name, Algorithm string
			Header, Set     map[string]any
			Remove          []string
			Accepted        *struct{ Client string }
		}
	}
	if err := json.Unmarshal(content, &f); err != nil {
		t.Fatal(err)
	}
	if f.Audience != Audience || len(f.Cases) < 30 {
		t.Fatalf("%q, %d cases", f.Audience, len(f.Cases))
	}
	i := authtest.New(t)
	d := Directory{}
	if err := json.Unmarshal([]byte(strings.Replace(directory(), "harness", f.Good["azp"].(string), 1)), &d); err != nil {
		t.Fatal(err)
	}
	a, err := build(f.Issuer, NewKeys(i.URL), d)
	if err != nil {
		t.Fatal(err)
	}
	a.now = func() time.Time { return time.Unix(f.Now, 0) }
	for _, c := range f.Cases {
		t.Run(c.Name, func(t *testing.T) {
			claims := maps.Clone(f.Good)
			maps.Copy(claims, c.Set)
			for _, name := range c.Remove {
				delete(claims, name)
			}
			var token string
			switch c.Algorithm {
			case "ES256":
				token = authtest.Sign(jwt.SigningMethodES256, "ec", i.EC, c.Header, claims)
			case "PS256":
				token = authtest.Sign(jwt.SigningMethodPS256, "rsa", i.RSA, c.Header, claims)
			case "RS384":
				token = authtest.Sign(jwt.SigningMethodRS384, "rsa", i.RSA, c.Header, claims)
			case "":
				token = authtest.Sign(jwt.SigningMethodRS256, "rsa", i.RSA, c.Header, claims)
			default:
				t.Fatalf("unknown algorithm %s", c.Algorithm)
			}
			got, err := a.Caller(t.Context(), "Bearer "+token)
			if c.Accepted == nil {
				if domain.CodeOf(err) != domain.Unauthenticated || got.Service != "" {
					t.Errorf("accepted: %+v %v", got, err)
				}
				return
			}
			// The directory knows this client only, so an answer proves which one was read.
			if err != nil || got.Service != service || c.Accepted.Client != f.Good["azp"] {
				t.Errorf("%+v %v", got, err)
			}
		})
	}
}
