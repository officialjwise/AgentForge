// Package domain holds the types and rules of ForgeRuntime that need no database, network or
// operating system.
package domain

import (
	"crypto/rand"
	"encoding/binary"
	"strings"
	"time"
)

// Prefix is the type of an external ID (docs/api/conventions.md section 5).
type Prefix string

// The prefixes that ForgeRuntime uses. Process, cleanup and local authorization are its own
// (packages/contracts/runtime/id-prefixes.v1.json).
const (
	Tenant             Prefix = "tnt"
	Project            Prefix = "prj"
	User               Prefix = "usr"
	Service            Prefix = "svc"
	Backend            Prefix = "bke"
	Workspace          Prefix = "wsp"
	Run                Prefix = "run"
	Attempt            Prefix = "att"
	Artifact           Prefix = "art"
	Decision           Prefix = "pdc"
	Event              Prefix = "evt"
	Request            Prefix = "req"
	Process            Prefix = "prc"
	Cleanup            Prefix = "cln"
	LocalAuthorization Prefix = "lwa"
)

const digits = "0123456789abcdefghjkmnpqrstvwxyz"

// UUID is the internal form of an ID, a UUIDv7.
type UUID [16]byte

// NewUUID makes a UUIDv7 (RFC 9562).
func NewUUID() UUID {
	var u UUID
	rand.Read(u[:]) // Never fails since Go 1.24.
	var ms [8]byte
	binary.BigEndian.PutUint64(ms[:], uint64(time.Now().UnixMilli()))
	copy(u[:6], ms[2:])
	u[6] = 0x70 | u[6]&0x0f
	u[8] = 0x80 | u[8]&0x3f
	return u
}

// NewID makes an external ID.
func NewID(p Prefix) string { return FormatID(p, NewUUID()) }

// FormatID writes the external form: the prefix and 26 characters of Crockford's base32.
func FormatID(p Prefix, u UUID) string {
	hi, lo := binary.BigEndian.Uint64(u[:8]), binary.BigEndian.Uint64(u[8:])
	var out [26]byte
	for i := 25; i >= 0; i-- {
		out[i] = digits[lo&31]
		lo = lo>>5 | hi<<59
		hi >>= 5
	}
	return string(p) + "_" + string(out[:])
}

// ParseID reads an external ID and refuses another prefix, another alphabet and anything that is no
// UUIDv7. Input is case-insensitive, as the conventions ask; FormatID gives the one stored form.
func ParseID(p Prefix, id string) (UUID, error) {
	text, found := strings.CutPrefix(id, string(p)+"_")
	if !found || len(text) != 26 || text[0] < '0' || text[0] > '7' {
		return UUID{}, badID(p)
	}
	var hi, lo uint64
	for i := range len(text) {
		c := text[i]
		if c >= 'A' && c <= 'Z' {
			c += 'a' - 'A'
		}
		d := strings.IndexByte(digits, c)
		if d < 0 {
			return UUID{}, badID(p)
		}
		hi = hi<<5 | lo>>59
		lo = lo<<5 | uint64(d)
	}
	var u UUID
	binary.BigEndian.PutUint64(u[:8], hi)
	binary.BigEndian.PutUint64(u[8:], lo)
	if u[6]>>4 != 7 || u[8]>>6 != 2 {
		return UUID{}, badID(p)
	}
	return u, nil
}

func badID(p Prefix) error { return Errorf(Invalid, "this is not a %s_ ID", p) }
