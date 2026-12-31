package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// StartMode is how the program of a run is started. It is part of the spec, so a decision about a program is
// never one about a known shell.
type StartMode string

const (
	// ByArgv starts a program with its arguments and without a shell. It is the mode if none is named, and
	// it is never written into the canonical form. So a run without the newer members keeps its hash.
	ByArgv StartMode = ""
	// ByShell hands a script to a shell. Only a decision that names this mode allows it.
	ByShell StartMode = "shell"
)

// MaxInput is how many bytes a run can be given as its input.
const MaxInput = 1 << 20

// Input names the bytes that a program reads from its standard input. The bytes are content of a customer and
// are kept apart from the spec. Whoever approves the run sees only this.
type Input struct {
	SHA256 string
	Size   uint64
}

var digestText = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Digest is the hash of content in the form that events and answers have.
func Digest(content []byte) string {
	sum := sha256.Sum256(content)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// IsDigest says whether a text has that form.
func IsDigest(s string) bool {
	hash, found := strings.CutPrefix(s, "sha256:")
	return found && digestText.MatchString(hash)
}

// NewInput names bytes. Nothing at all is no input.
func NewInput(content []byte) *Input {
	if len(content) == 0 {
		return nil
	}
	sum := sha256.Sum256(content)
	return &Input{SHA256: hex.EncodeToString(sum[:]), Size: uint64(len(content))}
}

// CheckInput refuses bytes that are not the ones that the spec names, and so the ones that were approved.
func (c Command) CheckInput(content []byte) error {
	given := NewInput(content)
	if (given == nil) != (c.Input == nil) || given != nil && *given != *c.Input {
		return Errorf(Invalid, "the input is not the one that the spec names")
	}
	return nil
}

// checkMode checks what belongs to the mode, apart from the length of the texts.
func (c Command) checkMode() error {
	switch c.Mode {
	case ByArgv:
		if len(c.Argv) == 0 || len(c.Argv) > maxArguments || c.Argv[0] == "" {
			return Errorf(Invalid, "argv has 1 to %d entries, and the first one is a program", maxArguments)
		}
		if c.Shell != "" || c.Script != "" {
			return Errorf(Invalid, "a shell and a script belong to the mode shell")
		}
	case ByShell:
		if len(c.Argv) != 0 {
			return Errorf(Invalid, "the mode shell has a script and no argv")
		}
		if !path.IsAbs(c.Shell) || path.Clean(c.Shell) != c.Shell {
			return Errorf(Invalid, "a shell is named by its full path")
		}
		if strings.TrimSpace(c.Script) == "" {
			return Errorf(Invalid, "the mode shell needs a script")
		}
	default:
		return Errorf(Invalid, "unknown mode of a command")
	}
	if i := c.Input; i != nil && (!digestText.MatchString(i.SHA256) || i.Size == 0 || i.Size > MaxInput) {
		return Errorf(Invalid, "an input has a SHA-256 and 1 to %d bytes", MaxInput)
	}
	return nil
}

// project adds the members that a plain program does not have.
func (c Command) project(into map[string]any) {
	if c.Mode != ByArgv {
		into["mode"], into["shell"], into["script"] = string(c.Mode), c.Shell, c.Script
	}
	if c.Input != nil {
		into["input"] = map[string]any{"sha256": c.Input.SHA256, "size": strconv.FormatUint(c.Input.Size, 10)}
	}
}

// read reads them back. A mode that is written out although it is the usual one is not canonical.
func (c *Command) read(r *reader, from map[string]any) {
	if mode, named := from["mode"]; named {
		c.Mode = StartMode(r.text(mode))
		r.check(c.Mode != ByArgv && c.Mode != "argv")
	}
	for name, field := range map[string]*string{"shell": &c.Shell, "script": &c.Script} {
		if v, named := from[name]; named {
			*field = r.text(v)
			r.check(*field != "")
		}
	}
	if v, named := from["input"]; named {
		input := r.object(v, "sha256", "size")
		size := r.text(input["size"])
		n, err := strconv.ParseUint(size, 10, 64)
		r.check(err == nil && decimal.MatchString(size))
		c.Input = &Input{SHA256: r.text(input["sha256"]), Size: n}
	}
}

// settable are the names that a run may give to its variables.
var settable = regexp.MustCompile(`^[A-Z_][A-Z0-9_]{0,127}$`)

var (
	// Read by a shell or by Git before they do anything that they were asked for.
	refused = []string{"HOME", "XDG_CONFIG_HOME", "ENV", "BASH_ENV", "BASHOPTS", "SHELLOPTS", "PROMPT_COMMAND", "PS4", "ZDOTDIR", "GCONV_PATH"}
	// Git takes any of its settings from such variables, and the loaders of Linux and macOS whole libraries.
	// The C library of Linux loads its converters from GCONV_PATH.
	refusedPrefixes = []string{"GIT_", "LD_", "DYLD_"}
)

// Startable says whether the variables are ones that a run may have (4B-F03). It is asked before every start and
// not when a spec is read, since a run from before these rules has to stay readable.
//
// This covers what a caller sets. A program can still set any variable for the programs that it starts itself,
// and other programs have variables of their own that change what they do. All of them are in the hash.
func (c Command) Startable() error {
	for name := range c.Environment {
		prefix := slices.ContainsFunc(refusedPrefixes, func(p string) bool { return strings.HasPrefix(name, p) })
		switch {
		case !settable.MatchString(name):
			return Errorf(Invalid, "a variable has a name of upper-case letters, digits and _")
		case prefix || slices.Contains(refused, name):
			return Errorf(Invalid, "a run cannot set the variable %s", name)
		}
	}
	return nil
}
