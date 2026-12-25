package auth

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"sync"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// The same times as in the control plane (services/api-gateway/src/identity/keys.ts).
const (
	fresh  = 10 * time.Minute // Fetched again after this.
	usable = time.Hour        // During an outage the last keys stay usable for this long.
	pause  = 30 * time.Second // Between two fetches, so forged tokens cannot flood the issuer.
	retry  = time.Second      // Between two fetches while there is no usable key.
)

type key struct {
	algorithm string // Empty if the issuer names none.
	public    crypto.PublicKey
}

// Keys are the public signing keys of the issuer.
type Keys struct {
	load func(context.Context) (map[string]key, error)
	now  func() time.Time

	mu       sync.Mutex
	keys     map[string]key
	fetched  time.Time
	tried    time.Time
	searched time.Time
}

// NewKeys reads the keys from a JWKS address.
func NewKeys(address string) *Keys {
	client := &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return &Keys{now: time.Now, load: func(ctx context.Context) (map[string]key, error) { return fetch(ctx, client, address) }}
}

// find returns the key with this ID. The lock is held during a fetch, so others wait for its result.
func (k *Keys) find(ctx context.Context, id string) (key, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	now := k.now()
	if now.Sub(k.fetched) > fresh {
		wait := pause
		if now.Sub(k.fetched) > usable {
			wait = retry
		}
		if now.Sub(k.tried) >= wait {
			k.refresh(ctx)
		}
	}
	if k.keys == nil || now.Sub(k.fetched) > usable {
		return key{}, domain.Errorf(domain.DependencyUnavailable, "the keys of the identity provider are not available")
	}
	found, ok := k.keys[id]
	if !ok && now.Sub(k.searched) >= pause {
		// The issuer may just have made it.
		k.searched = now
		k.refresh(ctx)
		found, ok = k.keys[id]
	}
	if !ok {
		return key{}, errors.New("unknown key")
	}
	return found, nil
}

func (k *Keys) refresh(ctx context.Context) {
	k.tried = k.now()
	// A caller who goes away must not make the fetch fail for the others.
	if keys, err := k.load(context.WithoutCancel(ctx)); err == nil {
		k.keys, k.fetched = keys, k.now()
	}
}

func fetch(ctx context.Context, client *http.Client, address string) (map[string]key, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the issuer answered %d", response.StatusCode)
	}
	content, err := io.ReadAll(io.LimitReader(response.Body, 256<<10))
	if err != nil {
		return nil, err
	}
	return parse(content)
}

// parse reads a JWKS. A key that is not for signatures, or of a kind that no allowed algorithm uses,
// is left out.
func parse(content []byte) (map[string]key, error) {
	var set struct {
		Keys []struct{ Kid, Kty, Use, Alg, N, E, Crv, X, Y string }
	}
	if err := json.Unmarshal(content, &set); err != nil {
		return nil, err
	}
	keys := map[string]key{}
	for _, j := range set.Keys {
		if j.Kid == "" || j.Use != "" && j.Use != "sig" {
			continue
		}
		var public crypto.PublicKey
		var err error
		switch {
		case j.Kty == "RSA":
			public, err = rsaKey(j.N, j.E)
		case j.Kty == "EC" && j.Crv == "P-256":
			public, err = ecKey(j.X, j.Y)
		default:
			continue
		}
		if err != nil {
			continue
		}
		if _, twice := keys[j.Kid]; twice {
			return nil, errors.New("two keys have one ID")
		}
		keys[j.Kid] = key{j.Alg, public}
	}
	if len(keys) == 0 {
		return nil, errors.New("the issuer has no usable key")
	}
	return keys, nil
}

func rsaKey(n, e string) (crypto.PublicKey, error) {
	modulus, err1 := base64.RawURLEncoding.DecodeString(n)
	exponent, err2 := base64.RawURLEncoding.DecodeString(e)
	if err := errors.Join(err1, err2); err != nil {
		return nil, err
	}
	public := &rsa.PublicKey{N: new(big.Int).SetBytes(modulus)}
	x := new(big.Int).SetBytes(exponent)
	if bits := public.N.BitLen(); bits < 2048 || bits > 8192 || x.BitLen() > 31 || x.Int64() < 3 || x.Bit(0) == 0 {
		return nil, errors.New("not an acceptable RSA key")
	}
	public.E = int(x.Int64())
	return public, nil
}

func ecKey(x, y string) (crypto.PublicKey, error) {
	a, err1 := base64.RawURLEncoding.DecodeString(x)
	b, err2 := base64.RawURLEncoding.DecodeString(y)
	if err := errors.Join(err1, err2); err != nil {
		return nil, err
	}
	if len(a) != 32 || len(b) != 32 {
		return nil, errors.New("not a P-256 key")
	}
	return ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, a...), b...))
}
