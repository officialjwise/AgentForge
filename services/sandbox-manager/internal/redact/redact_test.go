package redact

import (
	"bytes"
	"strings"
	"testing"
)

// Made up, and put together here so that nothing in this file looks like a secret.
var (
	value  = "made-up-value-one"
	longer = value + "-and-more"
	aws    = "AK" + "IA" + strings.Repeat("Z9", 8)
	github = "gh" + "p_" + strings.Repeat("aB3", 12)
	// The two forms of a token for an installation of a GitHub App.
	installed = "gh" + "s_" + strings.Repeat("aB3", 12)
	stateless = "gh" + "s_" + "1234567_" + "ey" + "J" + strings.Repeat("hb-G", 9) + "." + strings.Repeat("c_3V", 60) + "." + strings.Repeat("-x_9", 20)
	claude    = "sk-" + "ant-" + strings.Repeat("x_-1", 8)
	pem       = "-----BEGIN RSA PRI" + "VATE KEY-----\nProc-Type: 4,ENCRYPTED\n\n" + strings.Repeat("QUJD-RUY=\n", 40) + "-----END RSA PRI" + "VATE KEY-----"
)

func redactor(t testing.TB) *Redactor {
	t.Helper()
	r, err := New([][]byte{[]byte(value), []byte(longer)})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// inParts gives the whole answer for a stream that comes in these parts.
func inParts(t testing.TB, parts ...string) (string, int64) {
	r := redactor(t)
	var out []byte
	for _, p := range parts {
		out = append(out, r.Write([]byte(p))...)
	}
	return string(append(out, r.End()...)), r.Count()
}

var cases = map[string]struct {
	in, want string
	count    int64
}{
	"nothing":                     {"", "", 0},
	"plain text":                  {"go test ./... ok\nA g x - s\n", "go test ./... ok\nA g x - s\n", 0},
	"a value":                     {"a=" + value + ";", "a=[redacted];", 1},
	"the longer of two values":    {longer + "!", "[redacted]!", 1},
	"the shorter one after all":   {value + "-and-less", "[redacted]-and-less", 1},
	"a value right after another": {value + value, "[redacted][redacted]", 2},
	"a value after half of one":   {"made-up-" + value, "made-up-[redacted]", 1},
	"a value cut off at the end":  {"x " + value[:12], "x [redacted]", 1},
	"too little of a value":       {"x made-up", "x made-up", 0},
	"a key ID of AWS":             {"id " + aws + "\n", "id [redacted]\n", 1},
	"one that is too short":       {aws[:12] + " x", aws[:12] + " x", 0},
	"a token of GitHub":           {"(" + github + "tail)", "([redacted])", 1},
	"a token of an installation":  {installed + "\n", "[redacted]\n", 1},
	"its newer form":              {"T=" + stateless + " ok", "T=[redacted] ok", 1},
	"a token cut off at the end":  {github[:20], "[redacted]", 1},
	"a key of Anthropic":          {claude + ".", "[redacted].", 1},
	"a private key":               {"key:\n" + pem + "\nafter\n", "key:\n[redacted]\nafter\n", 1},
	"a private key without end":   {pem[:200], "[redacted]", 1},
	"two private keys":            {pem + "\n" + pem, "[redacted]\n[redacted]", 2},
	"six dashes before the end":   {strings.Replace(pem, "-----END", "------END", 1) + "after", "[redacted]after", 1},
	"a value inside a key":        {strings.Replace(pem, "QUJD", value, 1) + "after", "[redacted]after", 1},
	"a public key":                {"-----BEGIN PUBLIC KEY-----\nQUJD\n", "-----BEGIN PUBLIC KEY-----\nQUJD\n", 0},
	"a line of dashes":            {"----------\n-----BEGIN \n", "----------\n-----BEGIN \n", 0},
	"a key that never ends":       {pem[:40] + strings.Repeat("A", maxKey) + "after", "", 1},
}

func TestRedactor(t *testing.T) {
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			if name == "a key that never ends" {
				// Only its length is fixed: the output does not stay away for good.
				first := strings.Index(c.in, "\n")
				c.want = Mark + c.in[first+maxKey:]
				if !strings.HasSuffix(c.want, "after") {
					t.Fatalf("the case is wrong: %q", c.want)
				}
			}
			if got, n := inParts(t, c.in); got != c.want || n != c.count {
				t.Fatalf("%d: %q instead of %d: %q", n, got, c.count, c.want)
			}
			// Cut in two at every place, and byte by byte.
			for i := range min(len(c.in), 1000) {
				if got, n := inParts(t, c.in[:i], c.in[i:]); got != c.want || n != c.count {
					t.Fatalf("cut at %d: %d: %q", i, n, got)
				}
			}
			if got, n := inParts(t, strings.Split(c.in, "")...); got != c.want || n != c.count {
				t.Fatalf("byte by byte: %d: %q", n, got)
			}
		})
	}
}

// What cannot be the beginning of a secret is given out at once, so that somebody who watches sees it.
func TestNothingHeldBackForLong(t *testing.T) {
	r := redactor(t)
	if got := string(r.Write([]byte("ready? "))); got != "ready? " {
		t.Errorf("%q", got)
	}
	if got := string(r.Write([]byte("made-up"))); got != "" {
		t.Errorf("the beginning of a value was given out: %q", got)
	}
	if got := string(r.Write([]byte(" text"))); got != "made-up text" {
		t.Errorf("%q", got)
	}
}

func TestValuesThatCannotBeRedacted(t *testing.T) {
	for _, v := range []string{"", "seven77", strings.Repeat("x", longest+1)} {
		if _, err := New([][]byte{[]byte(v)}); err == nil {
			t.Errorf("%d bytes were accepted", len(v))
		}
	}
}

// Whatever comes and however it is cut, no registered value is left and the parts do not matter.
func FuzzRedactor(f *testing.F) {
	for _, c := range cases {
		f.Add([]byte(c.in), uint16(len(c.in)/2), uint16(len(c.in)/3))
	}
	f.Fuzz(func(t *testing.T, in []byte, a, b uint16) {
		i, j := min(int(a), len(in)), min(int(b), len(in))
		i, j = min(i, j), max(i, j)
		whole, n := inParts(t, string(in))
		cut, m := inParts(t, string(in[:i]), string(in[i:j]), string(in[j:]))
		if whole != cut || n != m {
			t.Fatalf("in one part %d: %q, in three %d: %q", n, whole, m, cut)
		}
		// The marks are taken out first: a value could come about only together with one.
		for _, piece := range bytes.Split([]byte(whole), []byte(Mark)) {
			if bytes.Contains(piece, []byte(value)) {
				t.Fatalf("a value is left in %q", whole)
			}
		}
	})
}
