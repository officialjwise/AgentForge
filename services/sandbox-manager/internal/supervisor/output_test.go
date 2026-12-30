package supervisor

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// A program can put something else in the place of its output. The worker neither follows it nor waits.
func TestOpenOutput(t *testing.T) {
	folder := t.TempDir()
	if err := os.WriteFile(filepath.Join(folder, "plain"), []byte("kept"), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := OpenOutput(folder, "plain")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if text, err := io.ReadAll(f); err != nil || string(text) != "kept" {
		t.Errorf("%q, %v", text, err)
	}
	for name, put := range map[string]func(string) error{
		"pipe":   func(path string) error { return syscall.Mkfifo(path, 0o600) },
		"link":   func(path string) error { return os.Symlink("plain", path) },
		"folder": func(path string) error { return os.Mkdir(path, 0o700) },
	} {
		if err := put(filepath.Join(folder, name)); err != nil {
			t.Fatal(err)
		}
		opened := make(chan error, 1)
		go func() {
			f, err := OpenOutput(folder, name)
			if err == nil {
				f.Close()
			}
			opened <- err
		}()
		select {
		case err := <-opened:
			if err == nil {
				t.Errorf("a %s was opened", name)
			}
		case <-time.After(10 * time.Second):
			t.Fatalf("a %s makes the worker wait", name)
		}
	}
}

// Hooks change what a supervisor does, so that tests can come in between. No program that is shipped has any.
func TestHooksAreForTests(t *testing.T) {
	calls, files := 0, 0
	err := filepath.WalkDir("../..", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && strings.HasPrefix(d.Name(), ".") && d.Name() != ".." {
			return fs.SkipDir // The tools of the build.
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		files++
		parsed, err := parser.ParseFile(token.NewFileSet(), path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(parsed, func(n ast.Node) bool {
			if name, ok := n.(*ast.Ident); ok && name.Name == "HandleWith" {
				calls++
				if filepath.Base(path) != "supervisor.go" || filepath.Base(filepath.Dir(path)) != "supervisor" {
					t.Errorf("%s uses HandleWith", path)
				}
			}
			return true
		})
		return nil
	})
	// The declaration, and Handle, which has no hooks.
	if err != nil || calls != 2 || files < 20 {
		t.Errorf("%d uses in %d files, %v", calls, files, err)
	}
}
