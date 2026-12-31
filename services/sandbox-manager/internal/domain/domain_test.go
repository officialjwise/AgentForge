package domain

import (
	"encoding/json"
	"flag"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"
)

const example = "wsp_01jz4z0000e00800000000000a"

func spec() RunSpec {
	return RunSpec{
		WorkspaceID: example, Trust: Trusted,
		Command: Command{Argv: []string{"go", "test", "./..."}, Environment: map[string]string{}},
	}
}

func isolated(level Isolation) CapabilityReport {
	r := CapabilityReport{
		SchemaVersion: "1.0", OS: "linux", MaxConcurrentRuns: 1, GuaranteeStatement: "For a test.",
		Isolation:    Verified[Isolation]{Value: level, Status: Available},
		Tenancy:      Verified[Tenancy]{Value: SharedHost, Status: Available},
		Architecture: Verified[string]{Value: "arm64", Status: Available},
	}
	return r
}

func TestIDs(t *testing.T) {
	id := NewUUID()
	text := FormatID(Run, id)
	back, err := ParseID(Run, text)
	if err != nil || back != id || len(text) != 30 {
		t.Fatalf("%s: %v", text, err)
	}
	if up, err := ParseID(Run, "run_"+strings.ToUpper(text[4:])); err != nil || up != id {
		t.Error("upper case is refused")
	}
	if FormatID(Tenant, UUID{}) != "tnt_"+strings.Repeat("0", 26) {
		t.Error("a zero UUID is written wrongly")
	}
	for _, bad := range []string{"", "run_", text[4:], "att_" + text[4:], text + "0", text[:29], "run_8" + text[5:],
		"run_" + strings.Repeat("0", 26), text[:29] + "u", text[:29] + "-", " " + text} {
		if _, err := ParseID(Run, bad); !Is(err, Invalid) {
			t.Errorf("%q: %v", bad, err)
		}
	}
}

func TestCleanPath(t *testing.T) {
	for _, good := range []string{"", "a", "a/b.txt", "...", "..a", ".git/config", "ünïcode/日本", "a b", strings.Repeat("x", 255)} {
		if err := CleanPath(good); err != nil {
			t.Errorf("%q: %v", good, err)
		}
	}
	for _, bad := range []string{"/", "/a", ".", "..", "a/..", "../a", "a/../b", "a/./b", "a//b", "a/", "a\\b", "a\x00", "a\n",
		"\xff", "a/\u2024\u2024/b", "\uff0e\uff0e/a", "a\u2215b", "a\u202eb", "a\u200b", strings.Repeat("x", 256),
		strings.Repeat("abcdefgh/", 460) + "a"} {
		if err := CleanPath(bad); !Is(err, PathOutside) {
			t.Errorf("%q: %v", bad, err)
		}
	}
}

// Nothing is downgraded: untrusted code runs only where isolation is verified (4A-F06, 4A-F07).
func TestSatisfies(t *testing.T) {
	untrusted := spec()
	untrusted.Trust = Untrusted
	untrusted, err := untrusted.Normalize()
	if err != nil || untrusted.RequiredIsolation != Container {
		t.Fatalf("%v %v", untrusted.RequiredIsolation, err)
	}
	trusted, _ := spec().Normalize()
	unverified := isolated(VM)
	unverified.Isolation.Status = NotVerified
	unknown := isolated("bubble")
	needsVM := trusted
	needsVM.RequiredIsolation = VM

	limited := trusted
	limited.Limits.PIDs = &Limit{Value: 10, Required: true}
	wished := trusted
	wished.Limits.PIDs = &Limit{Value: 10}
	advisory, enforced := isolated(TrustedLocalNone), isolated(TrustedLocalNone)
	advisory.Capabilities = []Capability{{Key: "limit.pids", Status: Available, Enforcement: Advisory}}
	enforced.Capabilities = []Capability{{Key: "limit.pids", Status: Available, Enforcement: Enforced}}
	profiled := trusted
	profiled.Profile = &ProfileRef{"small", "1"}

	for name, c := range map[string]struct {
		report CapabilityReport
		spec   RunSpec
		want   Code
	}{
		"trusted locally":              {isolated(TrustedLocalNone), trusted, ""},
		"untrusted locally":            {isolated(TrustedLocalNone), untrusted, IsolationRequired},
		"untrusted in a container":     {isolated(Container), untrusted, ""},
		"untrusted, not verified":      {unverified, untrusted, IsolationRequired},
		"untrusted, unknown isolation": {unknown, untrusted, IsolationRequired},
		"a container is no VM":         {isolated(Container), needsVM, IsolationRequired},
		"a microVM is more than a VM":  {isolated(MicroVM), needsVM, ""},
		"limit missing":                {isolated(TrustedLocalNone), limited, CapabilityUnsatisfied},
		"limit advisory":               {advisory, limited, CapabilityUnsatisfied},
		"limit enforced":               {enforced, limited, ""},
		"limit only wished":            {isolated(TrustedLocalNone), wished, ""},
		"profile not served":           {isolated(TrustedLocalNone), profiled, CapabilityUnsatisfied},
	} {
		err := c.report.Satisfies(c.spec)
		if c.want == "" && err != nil || c.want != "" && !Is(err, c.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if isolated(TrustedLocalNone).Selectable() || unverified.Selectable() || !isolated(Container).Selectable() {
		t.Error("only verified isolation may be selected without being named")
	}
	// FR-RUN-009. Isolation alone is not enough.
	for name, change := range map[string]func(*CapabilityReport){
		"tenancy":      func(r *CapabilityReport) { r.Tenancy.Status = NotVerified },
		"architecture": func(r *CapabilityReport) { r.Architecture.Status = NotVerified },
	} {
		r := isolated(Container)
		if change(&r); r.Selectable() {
			t.Errorf("a backend whose %s is not verified was selected without being named", name)
		}
	}
}

func TestReportsThatClaimTooMuch(t *testing.T) {
	for name, change := range map[string]func(*CapabilityReport){
		"no guarantee":      func(r *CapabilityReport) { r.GuaranteeStatement = "" },
		"unknown isolation": func(r *CapabilityReport) { r.Isolation.Value = "strong" },
		"unknown status":    func(r *CapabilityReport) { r.Tenancy.Status = "" },
		"no runs":           func(r *CapabilityReport) { r.MaxConcurrentRuns = 0 },
		"enforced but unverified": func(r *CapabilityReport) {
			r.Capabilities = []Capability{{Key: "a", Status: NotVerified, Enforcement: Enforced}}
		},
		"repeated": func(r *CapabilityReport) {
			c := Capability{Key: "a", Status: Missing, Enforcement: NotEnforced}
			r.Capabilities = []Capability{c, c}
		},
	} {
		r := isolated(Container)
		if err := r.Validate(); err != nil {
			t.Fatal(err)
		}
		change(&r)
		if !Is(r.Validate(), Invalid) {
			t.Errorf("%s is accepted", name)
		}
	}
}

func TestNormalizeRefuses(t *testing.T) {
	for name, change := range map[string]func(*RunSpec){
		"no trust":               func(s *RunSpec) { s.Trust = "" },
		"no workspace":           func(s *RunSpec) { s.WorkspaceID = "" },
		"no program":             func(s *RunSpec) { s.Command.Argv = nil },
		"empty program":          func(s *RunSpec) { s.Command.Argv = []string{"", "a"} },
		"NUL":                    func(s *RunSpec) { s.Command.Argv = []string{"a\x00b"} },
		"not UTF-8":              func(s *RunSpec) { s.Command.Argv = []string{"\xff"} },
		"variable name":          func(s *RunSpec) { s.Command.Environment = map[string]string{"A=B": "c"} },
		"unknown mode":           func(s *RunSpec) { s.Command.Mode = "terminal" },
		"script without a shell": func(s *RunSpec) { s.Command.Script = "true" },
		"shell without a script": func(s *RunSpec) { s.Command = Command{Mode: ByShell, Shell: "/bin/sh", Script: " \n"} },
		"shell with argv":        func(s *RunSpec) { s.Command.Mode, s.Command.Shell, s.Command.Script = ByShell, "/bin/sh", "true" },
		"shell without a path":   func(s *RunSpec) { s.Command = Command{Mode: ByShell, Shell: "sh", Script: "true"} },
		"shell by a detour":      func(s *RunSpec) { s.Command = Command{Mode: ByShell, Shell: "/bin/../bin/sh", Script: "true"} },
		"script that is no text": func(s *RunSpec) { s.Command = Command{Mode: ByShell, Shell: "/bin/sh", Script: "a\x00b"} },
		"script that is too long": func(s *RunSpec) {
			s.Command = Command{Mode: ByShell, Shell: "/bin/sh", Script: strings.Repeat("x", maxText+1)}
		},
		"input without bytes":    func(s *RunSpec) { s.Command.Input = &Input{SHA256: strings.Repeat("a", 64)} },
		"input without a digest": func(s *RunSpec) { s.Command.Input = &Input{Size: 1} },
		"too much input":         func(s *RunSpec) { s.Command.Input = &Input{SHA256: strings.Repeat("a", 64), Size: MaxInput + 1} },
		"zero limit":             func(s *RunSpec) { s.Limits.PIDs = &Limit{} },
		"week-long timeout":      func(s *RunSpec) { s.Limits.WallTimeoutMS = &Limit{Value: 1 << 40} },
		"half a profile":         func(s *RunSpec) { s.Profile = &ProfileRef{ProfileID: "small"} },
		"unknown isolation":      func(s *RunSpec) { s.RequiredIsolation = "strong" },
		"untrusted and isolated": func(s *RunSpec) { s.Trust, s.RequiredIsolation = Untrusted, TrustedLocalNone },
	} {
		s := spec()
		change(&s)
		if _, err := s.Normalize(); !Is(err, Invalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	s := spec()
	s.Command.WorkingDirectory = "../x"
	if _, err := s.Normalize(); !Is(err, PathOutside) {
		t.Errorf("working directory: %v", err)
	}
}

// The usual mode may be named in a request. It means the same, and the hash is that of a run of 4A.
func TestModeWrittenOut(t *testing.T) {
	plain, err := spec().Normalize()
	if err != nil {
		t.Fatal(err)
	}
	named := spec()
	named.Command.Mode = "argv"
	if named, err = named.Normalize(); err != nil {
		t.Fatal(err)
	}
	a, _ := plain.Hash()
	b, _ := named.Hash()
	c, _ := named.Canonical()
	if a != b || strings.Contains(string(c), "mode") {
		t.Errorf("%s, %s, %s", a, b, c)
	}
	// Stored like that it is not canonical.
	if s, err := ParseRunSpec([]byte(strings.Replace(string(c), `"argv":`, `"mode":"argv","argv":`, 1))); err == nil {
		t.Errorf("it is read: %+v", s)
	}
}

// Everything that the shell and the program get is in the hash, so a decision holds for nothing else.
func TestHashCoversTheCommand(t *testing.T) {
	base := func() RunSpec {
		s := spec()
		s.Command = Command{
			Mode: ByShell, Shell: "/bin/sh", Script: "true", Environment: map[string]string{"A": "1"},
			Input: &Input{SHA256: strings.Repeat("a", 64), Size: 7},
		}
		return s
	}
	hashes := map[string]string{}
	for name, change := range map[string]func(*Command){
		"nothing":  func(*Command) {},
		"shell":    func(c *Command) { c.Shell = "/bin/bash" },
		"script":   func(c *Command) { c.Script = "true " },
		"input":    func(c *Command) { c.Input.SHA256 = strings.Repeat("a", 63) + "b" },
		"length":   func(c *Command) { c.Input.Size = 8 },
		"no input": func(c *Command) { c.Input = nil },
		"variable": func(c *Command) { c.Environment["A"] = "2" },
		"same as a plan": func(c *Command) {
			*c = Command{Argv: []string{"/bin/sh", "-c", "true"}, Environment: c.Environment, Input: c.Input}
		},
	} {
		s := base()
		change(&s.Command)
		s, err := s.Normalize()
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		hash, err := s.Hash()
		if err != nil {
			t.Fatal(err)
		}
		if other, taken := hashes[hash]; taken {
			t.Errorf("%s and %s have the same hash", name, other)
		}
		hashes[hash] = name
		canonical, _ := s.Canonical()
		again, err := ParseRunSpec(canonical)
		if second, _ := again.Hash(); err != nil || second != hash {
			t.Errorf("%s does not read back: %v", name, err)
		}
	}
}

func TestVariables(t *testing.T) {
	for _, name := range []string{
		"HOME", "XDG_CONFIG_HOME", "GIT_DIR", "GIT_CONFIG_COUNT", "GIT_SSH_COMMAND", "GIT_", "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT",
		"DYLD_INSERT_LIBRARIES", "ENV", "BASH_ENV", "PROMPT_COMMAND", "PS4", "SHELLOPTS", "BASHOPTS", "ZDOTDIR", "GCONV_PATH", "home", "Path", "git_dir",
	} {
		s := spec()
		s.Command.Environment = map[string]string{name: "x"}
		if err := s.Command.Startable(); !Is(err, Invalid) {
			t.Errorf("%s: %v", name, err)
		}
		// A run that has it already can still be read.
		if _, err := s.Normalize(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	allowed := Command{Environment: map[string]string{"PATH": "/x", "LANG": "C", "TMPDIR": "/x", "GITHUB_ACTIONS": "1", "HOMEPAGE": "x", "_A1": "x", "LDFLAGS": "x"}}
	if err := allowed.Startable(); err != nil {
		t.Error(err)
	}
}

const vectorFile = "../../../../packages/contracts/fixtures/runtime/run-spec/vectors.v1.json"

var update = flag.Bool("update", false, "write canonical forms and hashes into the vector file")

type vector struct {
	Name       string          `json:"name"`
	Projection json.RawMessage `json:"projection"`
	Canonical  string          `json:"canonical"`
	SpecHash   string          `json:"spec_hash"`
}

type vectors struct {
	Description string   `json:"description"`
	Tag         string   `json:"tag"`
	Valid       []vector `json:"valid"`
	Invalid     []struct {
		Name     string `json:"name"`
		Document string `json:"document"`
	} `json:"invalid"`
}

// The same file is checked by packages/contracts/test/runtime-contract.test.ts with other code.
func TestRunSpecVectors(t *testing.T) {
	raw, err := os.ReadFile(vectorFile)
	if err != nil {
		t.Fatal(err)
	}
	var file vectors
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	if file.Tag != SpecTag || len(file.Valid) < 8 || len(file.Invalid) < 12 {
		t.Fatalf("tag %q, %d valid and %d invalid vectors", file.Tag, len(file.Valid), len(file.Invalid))
	}
	hashes := map[string]string{}
	for i, v := range file.Valid {
		s, err := ParseRunSpec(v.Projection)
		if err != nil {
			t.Fatalf("%s: %v", v.Name, err)
		}
		c, err := s.Canonical()
		if err != nil {
			t.Fatal(err)
		}
		hash, _ := s.Hash()
		if *update {
			file.Valid[i].Canonical, file.Valid[i].SpecHash = string(c), hash
		} else if string(c) != v.Canonical || hash != v.SpecHash {
			t.Errorf("%s:\n have %s %s\n want %s %s", v.Name, c, hash, v.Canonical, v.SpecHash)
		}
		if other, taken := hashes[hash]; taken {
			t.Errorf("%s and %s have the same hash", v.Name, other)
		}
		hashes[hash] = v.Name
		again, err := ParseRunSpec(c)
		if second, _ := again.Hash(); err != nil || second != hash {
			t.Errorf("%s: the canonical form does not read back: %v", v.Name, err)
		}
	}
	for _, v := range file.Invalid {
		if s, err := ParseRunSpec([]byte(v.Document)); err == nil {
			t.Errorf("%s is accepted: %+v", v.Name, s)
		}
	}
	if *update {
		out, _ := json.MarshalIndent(file, "", "  ")
		if err := os.WriteFile(vectorFile, append(out, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestLimitNames(t *testing.T) {
	var l Limits
	names := slices.Sorted(maps.Keys(l.fields()))
	for _, field := range l.fields() {
		*field = &Limit{Value: 1}
	}
	if len(names) != 7 || len(l.List()) != 7 || l.List()[0].Name != "cpu_millis" {
		t.Errorf("%v", l.List())
	}
}
