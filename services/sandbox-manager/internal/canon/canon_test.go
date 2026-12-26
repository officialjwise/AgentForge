package canon

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const fixtures = "../../../../packages/contracts/fixtures/evidence"

func read(t testing.TB, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The same vectors as the C++ library and the TypeScript contract tests.
func TestSharedCanonicalVectors(t *testing.T) {
	inputs, _ := filepath.Glob(filepath.Join(fixtures, "canonical", "*.input.json"))
	if len(inputs) < 14 {
		t.Fatalf("found %d vectors", len(inputs))
	}
	for _, input := range inputs {
		base := strings.TrimSuffix(input, ".input.json")
		t.Run(filepath.Base(base), func(t *testing.T) {
			v, err := Parse(read(t, input))
			if err != nil {
				t.Fatal(err)
			}
			got, err := Canonicalize(v)
			if err != nil {
				t.Fatal(err)
			}
			if want := read(t, base+".canonical"); !bytes.Equal(got, want) {
				t.Fatalf("got  %q\nwant %q", got, want)
			}
			var expected struct {
				Profile string
				Hashes  []struct{ Hash, Tag string }
			}
			if err := json.Unmarshal(read(t, base+".hashes.json"), &expected); err != nil {
				t.Fatal(err)
			}
			if expected.Profile != "agentforge-jcs-1" || len(expected.Hashes) == 0 {
				t.Fatalf("unexpected vector %+v", expected)
			}
			for _, h := range expected.Hashes {
				if got := Hash(h.Tag, got); got != h.Hash {
					t.Errorf("%s: got %s, want %s", h.Tag, got, h.Hash)
				}
			}
		})
	}
}

func TestSharedNegativeVectors(t *testing.T) {
	files, _ := filepath.Glob(filepath.Join(fixtures, "negative", "*.json"))
	if len(files) < 22 {
		t.Fatalf("found %d vectors", len(files))
	}
	for _, file := range files {
		t.Run(strings.TrimSuffix(filepath.Base(file), ".json"), func(t *testing.T) {
			var vector struct {
				ExpectedError string `json:"expected_error"`
				Input         string `json:"input_base64url"`
				Repeat        *struct {
					Count                int
					Prefix, Suffix, Unit string
				} `json:"input_repeat"`
			}
			if err := json.Unmarshal(read(t, file), &vector); err != nil {
				t.Fatal(err)
			}
			input, err := base64.RawURLEncoding.DecodeString(vector.Input)
			if err != nil {
				t.Fatal(err)
			}
			if r := vector.Repeat; r != nil {
				input = []byte(r.Prefix + strings.Repeat(r.Unit, r.Count) + r.Suffix)
			}
			if len(input) == 0 {
				t.Fatalf("no input: %s", read(t, file))
			}
			_, err = Parse(input)
			var refusal *Error
			if !errors.As(err, &refusal) || refusal.Code != vector.ExpectedError {
				t.Fatalf("got %v, want %s", err, vector.ExpectedError)
			}
		})
	}
}

func TestWritingHasTheLimitsOfReading(t *testing.T) {
	deep := any(int64(1))
	for range MaxDepth + 1 {
		deep = []any{deep}
	}
	half := strings.Repeat("a", MaxString)
	large := make([]any, 17)
	for i := range large {
		large[i] = half
	}
	for name, c := range map[string]struct {
		value any
		code  string
	}{
		"depth":    {deep, "json_depth_exceeded"},
		"string":   {half + "a", "json_string_too_long"},
		"document": {large, "json_document_too_large"},
		"integer":  {int64(maxInteger + 1), "json_number_out_of_range"},
		"utf-8":    {"\xff", "json_invalid_utf8"},
		"name":     {map[string]any{"\xff": nil}, "json_invalid_utf8"},
	} {
		if _, err := Canonicalize(c.value); err == nil || err.Error() != c.code {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	if _, err := Canonicalize(1.5); err == nil {
		t.Error("a float was written")
	}
}

// Whatever is accepted has one canonical form, which reads back as the same value.
func FuzzParse(f *testing.F) {
	for _, seed := range []string{`{"b":[1,-0,true,null],"a":"\ud83d\ude00\n"}`, `[]`, `"\u0000"`, `{"a":1,"a":2}`} {
		f.Add([]byte(seed))
	}
	f.Fuzz(func(t *testing.T, input []byte) {
		v, err := Parse(input)
		if err != nil {
			var refusal *Error
			if !errors.As(err, &refusal) {
				t.Fatalf("an error without a code: %v", err)
			}
			return
		}
		first, err := Canonicalize(v)
		if err != nil {
			return // Escapes can make the canonical form larger than the limit.
		}
		again, err := Parse(first)
		if err != nil {
			t.Fatalf("the canonical form %q is refused: %v", first, err)
		}
		second, err := Canonicalize(again)
		if err != nil || !bytes.Equal(first, second) {
			t.Fatalf("%q became %q (%v)", first, second, err)
		}
		if !json.Valid(first) {
			t.Fatalf("not JSON: %q", first)
		}
	})
}
