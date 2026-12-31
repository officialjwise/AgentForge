package local

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// A hash that is remembered is given again only for the same content, also if a program sets back the time of
// its last modification.
func TestDigests(t *testing.T) {
	var d digests
	path := filepath.Join(t.TempDir(), "tool")
	write := func(content string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, time.Unix(1, 0), time.Unix(1, 0)); err != nil {
			t.Fatal(err)
		}
	}
	is := func(content string) {
		t.Helper()
		if got := d.of(path); got == nil || *got != domain.Digest([]byte(content)) {
			t.Errorf("%q has the hash %v", content, got)
		}
	}
	write("one")
	is("one")
	if len(d.known) != 0 {
		t.Error("a file that has just changed is remembered")
	}
	time.Sleep(settled + 100*time.Millisecond)
	is("one")
	if len(d.known) != 1 {
		t.Error("nothing is remembered")
	}
	for v := range d.known {
		d.known[v] = "remembered"
	}
	if got := d.of(path); got == nil || *got != "remembered" {
		t.Errorf("the file was read again: %v", got)
	}
	write("two") // As long as the other, in the same file, and with the same time of modification.
	is("two")

	pipe := filepath.Join(t.TempDir(), "pipe")
	if err := syscall.Mkfifo(pipe, 0o755); err != nil {
		t.Fatal(err)
	}
	large := filepath.Join(t.TempDir(), "large")
	if err := os.WriteFile(large, nil, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(large, maxProgram+1); err != nil { // It takes no room.
		t.Fatal(err)
	}
	for _, path := range []string{pipe, large, filepath.Dir(large), large + "x"} {
		if got := d.of(path); got != nil {
			t.Errorf("%s has the hash %s", path, *got)
		}
	}
}

// The start says which file was found, and for a script which one.
func TestStartNamesTheProgram(t *testing.T) {
	a := adapter(t, Config{Stage: "test", State: t.TempDir(), Roots: []string{directory(t)}})
	w := workspace(t, a)
	tool := []byte("#!/bin/sh\nexit 0\n")
	if err := os.WriteFile(filepath.Join(w.LocalRoot, w.ID, "tool"), tool, 0o755); err != nil {
		t.Fatal(err)
	}
	digest := func(path string) string {
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return domain.Digest(content)
	}
	for name, c := range map[string]struct {
		change             func(*domain.RunSpec)
		argv0              string
		path, hash, script string
	}{
		"of the machine":   {nil, "true", "/usr/bin/true", "", ""},
		"of the workspace": {nil, "./tool", "tool", domain.Digest(tool), ""},
		"a script":         {inShell("exit 0"), "", "/bin/sh", digest("/bin/sh"), domain.Digest([]byte("exit 0"))},
	} {
		argv := []string{c.argv0}
		if c.argv0 == "" {
			argv = nil
		}
		all, _ := events(t, a, start(t, a, w, c.change, argv...))
		var p *domain.Program
		for _, e := range all {
			if e.Kind == domain.ProcessStarted {
				p = e.Program
			}
		}
		if p == nil || p.SHA256 == nil {
			t.Errorf("%s: %+v", name, p)
			continue
		}
		if c.hash == "" {
			c.hash = digest(c.path)
		}
		if p.Path != c.path || *p.SHA256 != c.hash || (p.Script == nil) != (c.script == "") || p.Script != nil && *p.Script != c.script {
			t.Errorf("%s: %s %s %v", name, p.Path, *p.SHA256, p.Script)
		}
	}
}
