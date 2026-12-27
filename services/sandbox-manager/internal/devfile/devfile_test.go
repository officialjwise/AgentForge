package devfile

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAllowed(t *testing.T) {
	for stage, want := range map[Stage]bool{"dev": true, "test": true, "": false, "staging": false, "prod": false, "DEV": false} {
		if got := Allowed(stage) == nil; got != want {
			t.Errorf("%q: %v", stage, got)
		}
	}
}

func TestRead(t *testing.T) {
	dir := t.TempDir()
	put := func(name, content string, mode os.FileMode) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}
		return path
	}
	good := put("good", `{"a": 1}`, 0o600)
	link := filepath.Join(dir, "link")
	if err := os.Symlink(good, link); err != nil {
		t.Fatal(err)
	}
	var v struct{ A int }
	if err := Read(good, &v); err != nil || v.A != 1 {
		t.Errorf("%+v, %v", v, err)
	}
	for what, path := range map[string]string{
		"writable by the group": put("group", `{}`, 0o620), "writable by everybody": put("all", `{}`, 0o602),
		"a link": link, "a folder": dir, "missing": filepath.Join(dir, "missing"), "an unknown name": put("name", `{"b": 1}`, 0o600),
		"two documents": put("two", `{} {}`, 0o600), "no JSON": put("none", "a", 0o600), "too large": put("large", `{"a": 1}`+strings.Repeat(" ", limit), 0o600),
	} {
		if err := Read(path, &v); err == nil {
			t.Errorf("%s is accepted", what)
		}
	}
}
