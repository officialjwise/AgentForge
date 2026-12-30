// Package redact takes secrets out of a stream of output before anybody stores or shows it.
//
// It knows two kinds: exact values that were registered for the run, and a few formats that give themselves
// away by how they begin. It does not find a secret that is encoded, broken up by other characters or of a
// format that is not listed here. So redacted output is still sensitive.
package redact

import (
	"bytes"
	"fmt"
	"strings"
)

// Mark stands where a secret was.
const Mark = "[redacted]"

const (
	// shortest is the least length of a registered value. A shorter one would be found everywhere.
	shortest = 8
	longest  = 4 << 10
	maxLabel = 64
	// maxKey ends the search for the end of a private key, so that a lone beginning does not hide all the
	// rest. The largest usual key has about 13 KiB.
	maxKey = 32 << 10
)

// token is a format with a fixed beginning.
type token struct {
	prefix string
	least  int // So many characters have to follow.
	more   func(c byte) bool
}

func word(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z'
}
func wordOr(others string) func(byte) bool {
	return func(c byte) bool { return word(c) || strings.IndexByte(others, c) >= 0 }
}
func upper(c byte) bool { return c >= '0' && c <= '9' || c >= 'A' && c <= 'Z' }

var tokens = []token{
	{"AKIA", 16, upper}, {"ASIA", 16, upper}, // AWS access key IDs.
	{"AIza", 35, wordOr("_-")},                                                     // Google API keys.
	{"ghp_", 36, word}, {"gho_", 36, word}, {"ghu_", 36, word}, {"ghr_", 36, word}, // GitHub.
	// GitHub for an installation. Newer ones are ghs_, a number, "_" and a JSON Web Token, whose parts are joined by dots.
	{"ghs_", 36, wordOr("_.-")},
	// GitHub and Anthropic. In two pieces, since a search for keys in this repository would stop at the prefix alone.
	{"github_" + "pat_", 22, wordOr("_")},
	{"sk-" + "ant-", 20, wordOr("_-")},
	{"xoxa-", 10, wordOr("-")}, {"xoxb-", 10, wordOr("-")}, {"xoxp-", 10, wordOr("-")}, {"xoxr-", 10, wordOr("-")},
	{"xoxs-", 10, wordOr("-")}, // Slack.
}

const (
	keyBegin = "-----BEGIN "
	keyEnd   = "-----END "
	dashes   = "-----"
)

// Redactor works on one stream. What it gives does not depend on how the stream was cut into parts.
type Redactor struct {
	values [][]byte
	first  [256]bool // A secret can begin with this byte.
	held   []byte    // Could be the beginning of a secret.
	within skipper   // Set while the rest of a secret is dropped.
	count  int64
}

// skipper drops the rest of a secret. It says for each byte whether that still belongs to it, and whether
// the secret ends with it.
type skipper interface {
	skip(c byte) (belongs, last bool)
}

// New makes a redactor for a stream. It refuses values that it could not take out in a useful way.
func New(values [][]byte) (*Redactor, error) {
	r := &Redactor{}
	for _, v := range values {
		if len(v) < shortest || len(v) > longest {
			return nil, fmt.Errorf("a secret has %d to %d bytes, or it cannot be redacted", shortest, longest)
		}
		r.values = append(r.values, bytes.Clone(v))
		r.first[v[0]] = true
	}
	for _, t := range tokens {
		r.first[t.prefix[0]] = true
	}
	r.first[keyBegin[0]] = true
	return r, nil
}

// Count says how many secrets were taken out.
func (r *Redactor) Count() int64 { return r.count }

// Write takes the next part and returns what can be kept. The end of it stays here for as long as it could
// be the beginning of a secret.
func (r *Redactor) Write(part []byte) []byte { return r.scan(part, false) }

// End returns what was held back. Nothing may follow.
func (r *Redactor) End() []byte { return r.scan(nil, true) }

func (r *Redactor) scan(part []byte, end bool) []byte {
	in := append(r.held, part...)
	r.held = nil
	out := make([]byte, 0, len(in))
	i := 0
	for i < len(in) {
		if r.within != nil {
			belongs, last := r.within.skip(in[i])
			if belongs {
				i++
			}
			if !belongs || last {
				r.within = nil
			}
			continue
		}
		if !r.first[in[i]] {
			out = append(out, in[i])
			i++
			continue
		}
		length, rest, open := r.match(in[i:], end)
		if open && !end {
			break
		}
		if length == 0 {
			out = append(out, in[i])
			i++
			continue
		}
		out = append(out, Mark...)
		r.count++
		r.within = rest
		i += length
	}
	r.held = bytes.Clone(in[i:])
	return out
}

// match looks for a secret at the beginning of what is there, and gives the longest one. Open means that more
// bytes could change the answer. Rest drops what may follow. At the end of the stream the beginning of a
// secret counts as one, if it is long enough to be worth something.
func (r *Redactor) match(in []byte, end bool) (length int, rest skipper, open bool) {
	found := func(n int, s skipper) {
		if n > length {
			length, rest = n, s
		}
	}
	for _, v := range r.values {
		switch {
		case bytes.HasPrefix(in, v):
			found(len(v), nil)
		case bytes.HasPrefix(v, in):
			open = true
			if end && len(in) >= shortest {
				found(len(in), nil)
			}
		}
	}
	for _, t := range tokens {
		if len(in) < len(t.prefix) {
			open = open || t.prefix[:len(in)] == string(in)
			continue
		}
		if string(in[:len(t.prefix)]) != t.prefix {
			continue
		}
		n := len(t.prefix)
		for n < len(in) && n < len(t.prefix)+t.least && t.more(in[n]) {
			n++
		}
		switch {
		case n == len(t.prefix)+t.least:
			found(n, following(t.more))
		case n == len(in):
			open = true
			if end && n-len(t.prefix) >= shortest {
				found(n, nil)
			}
		}
	}
	n, more := key(in)
	if n > 0 {
		found(n, &keyRest{})
	}
	return length, rest, open || more
}

// key recognizes the first line of a private key.
func key(in []byte) (length int, open bool) {
	if len(in) < len(keyBegin) {
		return 0, keyBegin[:len(in)] == string(in)
	}
	if string(in[:len(keyBegin)]) != keyBegin {
		return 0, false
	}
	label := in[len(keyBegin):]
	n := 0
	for n < len(label) && n <= maxLabel && (upper(label[n]) || label[n] == ' ') {
		n++
	}
	if n > maxLabel {
		return 0, false
	}
	tail := label[n:]
	if len(tail) < len(dashes) {
		return 0, dashes[:len(tail)] == string(tail)
	}
	if string(tail[:len(dashes)]) != dashes || !bytes.Contains(label[:n], []byte("PRIVATE KEY")) {
		return 0, false
	}
	return len(keyBegin) + n + len(dashes), false
}

// following drops everything of a kind.
type following func(byte) bool

func (f following) skip(c byte) (belongs, last bool) { return f(c), false }

// keyRest drops a private key to the end of its last line.
type keyRest struct {
	seen    int
	at      int // So much of keyEnd was read.
	label   int
	closing int // Dashes after the label.
}

func (k *keyRest) skip(c byte) (belongs, last bool) {
	k.seen++
	switch {
	case k.at < len(keyEnd):
		switch {
		case c == keyEnd[k.at]:
			k.at++
		case c == '-' && k.at == len(dashes): // More dashes than five: the last five count.
		case c == '-':
			k.at = 1
		default:
			k.at = 0
		}
	case c == '-':
		k.closing++
	default:
		k.closing = 0
		if k.label++; k.label > maxLabel {
			k.at, k.label = 0, 0
		}
	}
	return true, k.closing == len(dashes) || k.seen >= maxKey
}
