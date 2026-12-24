// Package authtest is an identity provider for tests: it has keys, publishes them and signs tokens.
package authtest

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Issuer signs with RSA (key "rsa") and P-256 (key "ec").
type Issuer struct {
	URL     string
	RSA     *rsa.PrivateKey
	EC      *ecdsa.PrivateKey
	Fetches atomic.Int32
	// Down makes the key set unavailable.
	Down atomic.Bool
}

// New starts an issuer for the time of a test.
func New(t testing.TB) *Issuer {
	t.Helper()
	i := &Issuer{}
	var err1, err2 error
	i.RSA, err1 = rsa.GenerateKey(rand.Reader, 2048)
	i.EC, err2 = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err1 != nil || err2 != nil {
		t.Fatal(err1, err2)
	}
	b64 := base64.RawURLEncoding.EncodeToString
	point, err := i.EC.PublicKey.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	set, _ := json.Marshal(map[string]any{"keys": []map[string]any{
		{"kid": "rsa", "kty": "RSA", "use": "sig", "n": b64(i.RSA.N.Bytes()), "e": b64(big.NewInt(int64(i.RSA.E)).Bytes())},
		{"kid": "ec", "kty": "EC", "use": "sig", "alg": "ES256", "crv": "P-256", "x": b64(point[1:33]), "y": b64(point[33:])},
		{"kid": "other", "kty": "OKP", "use": "sig"},
		{"kid": "encryption", "kty": "RSA", "use": "enc", "n": b64(i.RSA.N.Bytes()), "e": "AQAB"},
	}})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		i.Fetches.Add(1)
		if i.Down.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Write(set)
	}))
	t.Cleanup(server.Close)
	i.URL = server.URL
	return i
}

// Claims are those of a good access token of a service.
func (i *Issuer) Claims(client string) jwt.MapClaims {
	now := time.Now()
	return jwt.MapClaims{
		"iss": i.URL, "aud": "forge-runtime", "sub": "service-account-" + client, "azp": client, "typ": "Bearer",
		"iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix(),
	}
}

// Sign signs with a key and method, whether they belong together or not.
func Sign(method jwt.SigningMethod, id string, key crypto.PrivateKey, header map[string]any, claims jwt.MapClaims) string {
	token := jwt.NewWithClaims(method, claims)
	token.Header["kid"] = id
	for name, v := range header {
		if v == nil {
			delete(token.Header, name)
			continue
		}
		token.Header[name] = v
	}
	s, err := token.SignedString(key)
	if err != nil {
		panic(err)
	}
	return s
}

// Token is a good token.
func (i *Issuer) Token(client string) string {
	return Sign(jwt.SigningMethodRS256, "rsa", i.RSA, nil, i.Claims(client))
}
