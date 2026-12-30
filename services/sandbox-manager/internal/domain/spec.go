package domain

import (
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/canon"
)

// Trust says whether the code of a run is trusted (4A-F07).
type Trust string

const (
	Trusted   Trust = "trusted"
	Untrusted Trust = "untrusted"
)

func (t Trust) Known() bool { return t == Trusted || t == Untrusted }

// Limit is a requested bound. A required one fails the run if a backend cannot enforce it.
type Limit struct {
	Value    uint64
	Required bool
}

// Limits are the bounds of a run. Nil means that none was requested.
type Limits struct {
	CPUMillis, MemoryBytes, PIDs, DiskBytes, OpenFiles, OutputBytes, WallTimeoutMS *Limit
}

// NamedLimit is a limit with its name in the contract.
type NamedLimit struct {
	Name string
	Limit
}

func (l *Limits) fields() map[string]**Limit {
	return map[string]**Limit{
		"cpu_millis": &l.CPUMillis, "memory_bytes": &l.MemoryBytes, "pids": &l.PIDs,
		"disk_bytes": &l.DiskBytes, "open_files": &l.OpenFiles, "output_bytes": &l.OutputBytes,
		"wall_timeout_ms": &l.WallTimeoutMS,
	}
}

// List returns the limits that were requested, by name.
func (l Limits) List() []NamedLimit {
	fields := l.fields()
	var out []NamedLimit
	for _, name := range slices.Sorted(maps.Keys(fields)) {
		if limit := *fields[name]; limit != nil {
			out = append(out, NamedLimit{name, *limit})
		}
	}
	return out
}

// Command is what a run executes. Without a mode there is no shell: argv goes to the operating system as it is.
type Command struct {
	Mode             StartMode
	Argv             []string
	Shell, Script    string // Only in the mode shell. The script is one argument of the shell.
	Input            *Input // Nil is an input that is closed.
	WorkingDirectory string
	Environment      map[string]string
}

// RunSpec is everything that decides what a run does.
type RunSpec struct {
	WorkspaceID       string
	Trust             Trust
	Command           Command
	Limits            Limits
	Profile           *ProfileRef
	RequiredIsolation Isolation
}

const (
	maxArguments = 1024
	maxText      = 32 << 10
	maxAllText   = 256 << 10
	maxVariables = 256
	maxLimit     = 1<<63 - 1
	maxTimeout   = 7 * 24 * time.Hour
)

var (
	variable = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,127}$`)
	word     = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	decimal  = regexp.MustCompile(`^(0|[1-9][0-9]{0,19})$`)
)

// Normalize fills in the isolation that a spec leaves open and checks everything. Only a normalized
// spec has a hash.
func (s RunSpec) Normalize() (RunSpec, error) {
	id, err := ParseID(Workspace, s.WorkspaceID)
	if err != nil {
		return s, err
	}
	s.WorkspaceID = FormatID(Workspace, id)
	if !s.Trust.Known() {
		return s, Errorf(Invalid, "trust is trusted or untrusted")
	}
	if s.RequiredIsolation == "" {
		s.RequiredIsolation = TrustedLocalNone
		if s.Trust == Untrusted {
			s.RequiredIsolation = Container
		}
	}
	if !s.RequiredIsolation.known() {
		return s, Errorf(Invalid, "unknown isolation level")
	}
	if s.Trust == Untrusted && !s.RequiredIsolation.AtLeast(Container) {
		return s, Errorf(Invalid, "an untrusted run needs container isolation or stronger")
	}
	if s.Command.Mode == "argv" {
		s.Command.Mode = ByArgv
	}
	if err := s.Command.checkMode(); err != nil {
		return s, err
	}
	total := 0
	text := func(v string) bool {
		total += len(v)
		return len(v) <= maxText && utf8.ValidString(v) && !strings.ContainsRune(v, 0)
	}
	for _, a := range s.Command.Argv {
		if !text(a) {
			return s, Errorf(Invalid, "an argument is too long or not text")
		}
	}
	if !text(s.Command.Shell) || !text(s.Command.Script) {
		return s, Errorf(Invalid, "the script is too long or not text")
	}
	if CleanPath(s.Command.WorkingDirectory) != nil {
		return s, Errorf(PathOutside, "the working directory is a path inside the workspace")
	}
	if len(s.Command.Environment) > maxVariables {
		return s, Errorf(Invalid, "at most %d environment variables", maxVariables)
	}
	for name, value := range s.Command.Environment {
		if !variable.MatchString(name) || !text(value) {
			return s, Errorf(Invalid, "an environment variable has no valid name or value")
		}
	}
	if total > maxAllText {
		return s, Errorf(Invalid, "arguments, script and environment are too long together")
	}
	for _, l := range s.Limits.List() {
		if l.Value == 0 || l.Value > maxLimit {
			return s, Errorf(Invalid, "the limit %s is out of range", l.Name)
		}
	}
	if t := s.Limits.WallTimeoutMS; t != nil && t.Value > uint64(maxTimeout.Milliseconds()) {
		return s, Errorf(Invalid, "wall_timeout is at most %s", maxTimeout)
	}
	if p := s.Profile; p != nil && (!word.MatchString(p.ProfileID) || !word.MatchString(p.CatalogueVersion)) {
		return s, Errorf(Invalid, "a compute profile has an ID and a catalogue version")
	}
	return s, nil
}

// SpecTag separates this hash from every other one.
const SpecTag = "agentforge/runtime/run-spec/v1"

// Canonical is the projection of docs/architecture/runtime-state-machines.md section 6 as
// agentforge-jcs-1. The spec has to be normalized.
func (s RunSpec) Canonical() ([]byte, error) {
	argv := make([]any, len(s.Command.Argv))
	for i, a := range s.Command.Argv {
		argv[i] = a
	}
	environment := map[string]any{}
	for name, value := range s.Command.Environment {
		environment[name] = value
	}
	limits := map[string]any{}
	for _, l := range s.Limits.List() {
		limits[l.Name] = map[string]any{"value": strconv.FormatUint(l.Value, 10), "required": l.Required}
	}
	command := map[string]any{"argv": argv, "working_directory": s.Command.WorkingDirectory, "environment": environment}
	s.Command.project(command)
	projection := map[string]any{
		"workspace_id":       s.WorkspaceID,
		"trust":              string(s.Trust),
		"command":            command,
		"limits":             limits,
		"required_isolation": string(s.RequiredIsolation),
	}
	if s.Profile != nil {
		projection["profile"] = map[string]any{
			"profile_id": s.Profile.ProfileID, "catalogue_version": s.Profile.CatalogueVersion,
		}
	}
	return canon.Canonicalize(projection)
}

// Hash is the spec_hash that a policy decision binds.
func (s RunSpec) Hash() (string, error) {
	c, err := s.Canonical()
	if err != nil {
		return "", Errorf(Invalid, "the run spec cannot be hashed").Because(err)
	}
	return canon.Hash(SpecTag, c), nil
}

// ParseRunSpec reads the projection back, strictly: an unknown or missing member is an error. The
// result is normalized.
func ParseRunSpec(document []byte) (RunSpec, error) {
	v, err := canon.Parse(document)
	if err != nil {
		return RunSpec{}, Errorf(Invalid, "the run spec is not strict JSON").Because(err)
	}
	r := reader{}
	top := r.object(v, "workspace_id", "trust", "command", "limits", "required_isolation", "?profile")
	command := r.object(top["command"], "argv", "working_directory", "environment", "?mode", "?shell", "?script", "?input")
	s := RunSpec{
		WorkspaceID:       r.text(top["workspace_id"]),
		Trust:             Trust(r.text(top["trust"])),
		RequiredIsolation: Isolation(r.text(top["required_isolation"])),
		Command: Command{
			WorkingDirectory: r.text(command["working_directory"]),
			Environment:      map[string]string{},
		},
	}
	s.Command.read(&r, command)
	argv, ok := command["argv"].([]any)
	r.check(ok)
	for _, a := range argv {
		s.Command.Argv = append(s.Command.Argv, r.text(a))
	}
	environment, ok := command["environment"].(map[string]any)
	r.check(ok)
	for name, value := range environment {
		s.Command.Environment[name] = r.text(value)
	}
	limits, ok := top["limits"].(map[string]any)
	r.check(ok)
	fields := s.Limits.fields()
	for name, value := range limits {
		field, known := fields[name]
		r.check(known)
		limit := r.object(value, "value", "required")
		number := r.text(limit["value"])
		n, err := strconv.ParseUint(number, 10, 64)
		required, ok := limit["required"].(bool)
		r.check(ok && err == nil && decimal.MatchString(number))
		if known {
			*field = &Limit{Value: n, Required: required}
		}
	}
	if profile, named := top["profile"]; named {
		p := r.object(profile, "profile_id", "catalogue_version")
		s.Profile = &ProfileRef{ProfileID: r.text(p["profile_id"]), CatalogueVersion: r.text(p["catalogue_version"])}
	}
	if r.failed || s.RequiredIsolation == "" {
		return RunSpec{}, Errorf(Invalid, "the run spec does not have the form of the contract")
	}
	return s.Normalize()
}

// reader collects whether anything did not have the expected form.
type reader struct{ failed bool }

func (r *reader) check(ok bool) { r.failed = r.failed || !ok }

func (r *reader) text(v any) string {
	s, ok := v.(string)
	r.check(ok)
	return s
}

// object returns the members if they are exactly the named ones. "?" marks an optional name.
func (r *reader) object(v any, names ...string) map[string]any {
	m, ok := v.(map[string]any)
	r.check(ok)
	known := 0
	for _, name := range names {
		name, optional := strings.CutPrefix(name, "?")
		_, there := m[name]
		r.check(there || optional)
		if there {
			known++
		}
	}
	r.check(known == len(m))
	return m
}
