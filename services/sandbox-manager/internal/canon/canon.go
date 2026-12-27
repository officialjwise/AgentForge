// Package canon implements agentforge-jcs-1, the canonical JSON of ADR-0024, and its tagged hash.
//
// A value is nil, bool, int64, string, []any or map[string]any. The profile has no other numbers.
// The C++ library in native/evidence-integrity and the TypeScript contract tests implement the same
// profile; all of them pass the vectors in packages/contracts/fixtures/evidence.
package canon

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"slices"
	"strconv"
	"unicode/utf16"
	"unicode/utf8"
)

// Limits of the profile. They hold for parsing and for writing.
const (
	MaxDepth    = 32
	MaxString   = 65536
	MaxDocument = 1 << 20
	maxInteger  = 1<<53 - 1
)

// Error is a refusal with the code that every implementation of the profile gives.
type Error struct{ Code string }

func (e *Error) Error() string { return e.Code }

func fail(code string) error { return &Error{Code: code} }

// Canonicalize writes the one canonical form of a value.
func Canonicalize(v any) ([]byte, error) {
	out, err := appendValue(nil, v, 0)
	if err != nil {
		return nil, err
	}
	if len(out) > MaxDocument {
		return nil, fail("json_document_too_large")
	}
	return out, nil
}

func appendValue(out []byte, v any, depth int) ([]byte, error) {
	switch v := v.(type) {
	case nil:
		return append(out, "null"...), nil
	case bool:
		return strconv.AppendBool(out, v), nil
	case int64:
		if v > maxInteger || v < -maxInteger {
			return nil, fail("json_number_out_of_range")
		}
		return strconv.AppendInt(out, v, 10), nil
	case string:
		return appendString(out, v)
	case []any:
		if depth == MaxDepth {
			return nil, fail("json_depth_exceeded")
		}
		out = append(out, '[')
		for i, item := range v {
			if i > 0 {
				out = append(out, ',')
			}
			var err error
			if out, err = appendValue(out, item, depth+1); err != nil {
				return nil, err
			}
		}
		return append(out, ']'), nil
	case map[string]any:
		if depth == MaxDepth {
			return nil, fail("json_depth_exceeded")
		}
		names := make([]string, 0, len(v))
		for name := range v {
			names = append(names, name)
		}
		slices.SortFunc(names, compareUTF16)
		out = append(out, '{')
		for i, name := range names {
			if i > 0 {
				out = append(out, ',')
			}
			var err error
			if out, err = appendString(out, name); err != nil {
				return nil, err
			}
			out = append(out, ':')
			if out, err = appendValue(out, v[name], depth+1); err != nil {
				return nil, err
			}
		}
		return append(out, '}'), nil
	}
	return nil, fmt.Errorf("canon: a %T is not part of the profile", v)
}

// RFC 8785 orders member names by UTF-16 code units, which differs from the order of code points for
// characters outside the basic plane.
func compareUTF16(a, b string) int {
	return slices.Compare(utf16.Encode([]rune(a)), utf16.Encode([]rune(b)))
}

func appendString(out []byte, s string) ([]byte, error) {
	if len(s) > MaxString {
		return nil, fail("json_string_too_long")
	}
	if !utf8.ValidString(s) {
		return nil, fail("json_invalid_utf8")
	}
	out = append(out, '"')
	for i := range len(s) {
		switch c := s[i]; c {
		case '"', '\\':
			out = append(out, '\\', c)
		case '\b':
			out = append(out, `\b`...)
		case '\t':
			out = append(out, `\t`...)
		case '\n':
			out = append(out, `\n`...)
		case '\f':
			out = append(out, `\f`...)
		case '\r':
			out = append(out, `\r`...)
		default:
			if c < 0x20 {
				out = fmt.Appendf(out, `\u%04x`, c)
			} else {
				out = append(out, c)
			}
		}
	}
	return append(out, '"'), nil
}

// Hash is SHA-256(u32be(len(tag)) || tag || u64be(len(m)) || m), as "sha256:" and lowercase hex.
func Hash(tag string, message []byte) string {
	h := sha256.New()
	var n [8]byte
	binary.BigEndian.PutUint32(n[:4], uint32(len(tag)))
	h.Write(n[:4])
	h.Write([]byte(tag))
	binary.BigEndian.PutUint64(n[:], uint64(len(message)))
	h.Write(n[:])
	h.Write(message)
	return "sha256:" + hex.EncodeToString(h.Sum(nil))
}
