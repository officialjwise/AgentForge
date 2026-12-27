package workspacefs

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

const secret = "outside the workspace"

// tree makes a workspace next to a file that nobody may reach.
func tree(t testing.TB) (*FS, string) {
	t.Helper()
	base := t.TempDir()
	dir := filepath.Join(base, "workspace")
	must(t, os.MkdirAll(filepath.Join(dir, "src"), 0o755))
	must(t, os.MkdirAll(filepath.Join(base, "outside"), 0o755))
	must(t, os.WriteFile(filepath.Join(base, "outside", "secret"), []byte(secret), 0o644))
	must(t, os.WriteFile(filepath.Join(dir, "src", "main.go"), []byte("package main\n"), 0o644))
	root, err := os.OpenRoot(dir)
	must(t, err)
	f := New(root, 0)
	t.Cleanup(func() { f.Close() })
	return f, dir
}

func must(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func want(t *testing.T, what string, err error, codes ...domain.Code) {
	t.Helper()
	for _, c := range codes {
		if domain.Is(err, c) {
			return
		}
	}
	t.Errorf("%s: %v, expected one of %v", what, err, codes)
}

func TestReadWriteCycle(t *testing.T) {
	f, dir := tree(t)
	digest, err := f.Create("docs/a/note.txt", []byte("one\ntwo\n"), true)
	must(t, err)
	content, read, truncated, err := f.Read("docs/a/note.txt", 0)
	if err != nil || string(content) != "one\ntwo\n" || read != digest || truncated {
		t.Fatalf("%q %s %v %v", content, read, truncated, err)
	}
	if content, read, truncated, _ := f.Read("docs/a/note.txt", 3); string(content) != "one" || read != "" || !truncated {
		t.Errorf("cut off: %q %s %v", content, read, truncated)
	}
	must(t, os.Chmod(filepath.Join(dir, "docs/a/note.txt"), 0o750))
	next, added, removed, err := f.Edit("docs/a/note.txt", digest, []byte("one\n2\nthree\n"))
	if err != nil || added != 2 || removed != 1 {
		t.Fatalf("+%d -%d %v", added, removed, err)
	}
	info, err := f.Stat("docs/a/note.txt", true)
	if err != nil || info.SHA256 != next || info.Type != File || info.Size != 12 || info.Links != 1 {
		t.Errorf("%+v %v", info, err)
	}
	if mode, _ := os.Stat(filepath.Join(dir, "docs/a/note.txt")); mode.Mode().Perm() != 0o750 {
		t.Errorf("the edit changed the mode to %v", mode.Mode())
	}
	_, _, _, err = f.Edit("docs/a/note.txt", digest, []byte("late"))
	want(t, "edit with an old digest", err, domain.ExpectedHashMismatch)
	_, err = f.Create("docs/a/note.txt", nil, false)
	want(t, "create over a file", err, domain.PathConflict)
	_, err = f.Create("no/parent", nil, false)
	want(t, "create without a directory", err, domain.NotFound)
	want(t, "delete with an old digest", f.Delete("docs/a/note.txt", digest), domain.ExpectedHashMismatch)
	want(t, "delete a full directory", f.Delete("docs", ""), domain.PathConflict)
	must(t, f.Delete("docs/a/note.txt", next))
	must(t, f.Delete("docs/a", ""))
	_, err = f.Stat("docs/a", false)
	want(t, "stat after delete", err, domain.NotFound)
	left, _ := os.ReadDir(filepath.Join(dir, "docs"))
	if len(left) != 0 {
		t.Errorf("temporary files remain: %v", left)
	}
}

func TestLimits(t *testing.T) {
	f, dir := tree(t)
	f.limit = 10
	_, err := f.Create("big", make([]byte, 11), false)
	want(t, "create", err, domain.FileTooLarge)
	must(t, os.WriteFile(filepath.Join(dir, "big"), make([]byte, 11), 0o644))
	_, _, _, err = f.Edit("big", Digest(make([]byte, 11)), nil)
	want(t, "edit of a large file", err, domain.FileTooLarge)
	if content, _, truncated, err := f.Read("big", 1000); err != nil || len(content) != 10 || !truncated {
		t.Errorf("%d bytes, %v, %v", len(content), truncated, err)
	}
	_, err = f.Stat("big", true)
	want(t, "the digest of a large file", err, domain.FileTooLarge)
	if info, err := f.Stat("big", false); err != nil || info.Size != 11 {
		t.Errorf("without its digest: %+v, %v", info, err)
	}
}

func TestListPages(t *testing.T) {
	f, dir := tree(t)
	for _, n := range []string{"c", "a", "b"} {
		must(t, os.WriteFile(filepath.Join(dir, "src", n), nil, 0o644))
	}
	must(t, os.Symlink("../../outside", filepath.Join(dir, "src", "link")))
	var seen []string
	after := ""
	for {
		page, more, err := f.List("src", after, 2)
		must(t, err)
		for _, e := range page {
			seen = append(seen, e.Path+":"+string(e.Type))
			after = filepath.Base(e.Path)
			if e.Type == Symlink && e.Target != "../../outside" {
				t.Errorf("target %q", e.Target)
			}
		}
		if !more {
			break
		}
	}
	if got := strings.Join(seen, " "); got != "src/a:file src/b:file src/c:file src/link:symlink src/main.go:file" {
		t.Error(got)
	}
}

func TestLinksInside(t *testing.T) {
	f, dir := tree(t)
	must(t, os.Symlink("src", filepath.Join(dir, "code")))
	must(t, os.Symlink("../code/./main.go", filepath.Join(dir, "src", "again")))
	if content, _, _, err := f.Read("code/again", 0); err != nil || string(content) != "package main\n" {
		t.Errorf("read: %q %v", content, err)
	}
	if info, err := f.Stat("code/again", true); err != nil || info.Type != Symlink || info.SHA256 != "" {
		t.Errorf("stat: %+v %v", info, err)
	}
	if entries, _, err := f.List("code", "", 0); err != nil || len(entries) != 2 {
		t.Errorf("list: %v %v", entries, err)
	}
	digest := Digest([]byte("package main\n"))
	_, _, _, err := f.Edit("src/again", digest, nil)
	want(t, "edit a link", err, domain.SymlinkWriteDenied)
	_, _, _, err = f.Edit("code/main.go", digest, nil)
	want(t, "edit through a link", err, domain.SymlinkWriteDenied)
	_, err = f.Create("code/new", nil, true)
	want(t, "create through a link", err, domain.SymlinkWriteDenied)
	want(t, "delete through a link", f.Delete("code/main.go", ""), domain.SymlinkWriteDenied)
	must(t, f.Delete("code", ""))
	if _, err := os.Stat(filepath.Join(dir, "src", "main.go")); err != nil {
		t.Error("deleting a link deleted its target")
	}
}

func TestHardLinksAndSpecialFiles(t *testing.T) {
	f, dir := tree(t)
	must(t, os.Link(filepath.Join(dir, "..", "outside", "secret"), filepath.Join(dir, "hard")))
	_, _, _, err := f.Edit("hard", Digest([]byte(secret)), []byte("changed"))
	want(t, "edit a hard link", err, domain.PathConflict)
	must(t, syscall.Mkfifo(filepath.Join(dir, "pipe"), 0o644))
	_, _, _, err = f.Read("pipe", 0)
	want(t, "read a pipe", err, domain.PathConflict)
	_, _, _, err = f.Read("src", 0)
	want(t, "read a directory", err, domain.PathConflict)
	_, _, err = f.List("src/main.go", "", 0)
	want(t, "list a file", err, domain.PathConflict)
	want(t, "delete the workspace", f.Delete("", ""), domain.PathConflict)
}

// The escape corpus (4A-N05). Every operation refuses every path, and nothing outside is read or
// changed. "missing" entries are paths that lead nowhere inside, where not found is the refusal.
func TestEscapeCorpus(t *testing.T) {
	f, dir := tree(t)
	outside := filepath.Join(dir, "..", "outside")
	for link, target := range map[string]string{
		"abs-dir": outside, "abs-file": filepath.Join(outside, "secret"), "root": "/", "etc": "/etc",
		"rel-dir": "../outside", "rel-file": "../outside/secret", "up": "..", "sideways": "src/../../outside",
		"chain1": "chain2", "chain2": "chain3", "chain3": "../outside", "loop1": "loop2", "loop2": "loop1", "self": "self",
		"src/deep": "../../outside/secret", "src/back": "../..", "sibling": "../workspace/../outside/secret",
		"dangling": "../outside/new", "back-in": "../workspace/src/main.go",
	} {
		must(t, os.Symlink(target, filepath.Join(dir, link)))
	}
	corpus := []string{
		// Relative and absolute
		"..", "../", "../outside/secret", "../../etc/passwd", "src/../../outside/secret", "src/..", "src/../..", "./src", ".",
		"src/.", "src/./main.go", "src//main.go", "//etc/passwd", "/", "/etc/passwd", outside + "/secret", "src/main.go/", "/src/main.go",
		"src/../src/main.go", "../workspace/src/main.go",
		// Links
		"abs-dir/secret", "abs-file", "root/etc/passwd", "etc/passwd", "rel-dir/secret", "rel-file", "up/outside/secret", "sideways/secret",
		"chain1/secret", "loop1", "loop1/x", "self", "self/self/x", "src/deep", "src/back/outside/secret", "sibling", "dangling", "back-in",
		// Bytes that the operating system or a reader may take for something else
		"src\x00/main.go", "src/main.go\x00.txt", "\x00", "src/\nmain.go", "src/main.go\r", "src/\x1b[2K", "src/\x7f", "\xff\xfe", "src/\xc0\xae\xc0\xae/x", "\xe2\x80",
		// Other separators
		`..\outside\secret`, `src\main.go`, `C:\Windows`, `\\server\share`,
		// Lookalikes
		"\u2024\u2024/outside/secret", "\u2025/outside/secret", "\uff0e\uff0e/outside/secret", "..\u2215outside\u2215secret", "..\u2044outside",
		"..\uff0foutside", "src\u29f8main.go", "\ufe52\ufe52/outside", "..\uff3coutside", "\u2026/x",
		// Invisible
		"src\u200b/main.go", "src/main\u202eog.", "\ufeffsrc/main.go", "src/\u2028", "src/main.go\u00ad",
		// Too long
		strings.Repeat("a", 256), "src/" + strings.Repeat("ü", 128), strings.Repeat("a/", 2100) + "a",
	}
	if runtime.GOOS == "darwin" {
		corpus = append(corpus, "SRC/main.go", "src/MAIN.go", "Src/Main.Go", "\u017frc/main.go")
	}
	if len(corpus) < 50 {
		t.Fatalf("only %d cases", len(corpus))
	}
	refusal := []domain.Code{domain.PathOutside, domain.PathConflict, domain.SymlinkWriteDenied}
	for _, path := range corpus {
		_, _, _, err := f.Read(path, 0)
		want(t, "read "+path, err, refusal...)
		_, _, _, err = f.Edit(path, Digest([]byte(secret)), []byte("changed"))
		want(t, "edit "+path, err, refusal...)
		_, _, _, err = f.Edit(path, Digest([]byte("package main\n")), []byte("changed"))
		want(t, "edit "+path, err, refusal...)
		_, err = f.Create(path, []byte("changed"), true)
		want(t, "create "+path, err, refusal...)
		_, _, err = f.List(path, "", 0)
		want(t, "list "+path, err, refusal...)
		if info, err := f.Stat(path, true); err == nil && (info.Type != Symlink || info.SHA256 != "") {
			t.Errorf("stat %q: %+v", path, info)
		}
		// A link may be deleted, never what is behind it.
		if info, err := f.Stat(path, false); err != nil || info.Type != Symlink {
			want(t, "delete "+path, f.Delete(path, ""), refusal...)
		}
	}
	entries, _ := os.ReadDir(outside)
	content, _ := os.ReadFile(filepath.Join(outside, "secret"))
	inside, _ := os.ReadFile(filepath.Join(dir, "src", "main.go"))
	if len(entries) != 1 || string(content) != secret || string(inside) != "package main\n" {
		t.Errorf("something changed: %v %q %q", entries, content, inside)
	}
	t.Logf("%d paths refused by read, list, create, edit and delete on %s", len(corpus), runtime.GOOS)
}

// A directory of the path is replaced by a link to the outside again and again while the API works.
func TestSymlinkSwapRace(t *testing.T) {
	f, dir := tree(t)
	outside := filepath.Join(dir, "..", "outside")
	must(t, os.WriteFile(filepath.Join(outside, "main.go"), []byte(secret), 0o644))
	real, parked := filepath.Join(dir, "src"), filepath.Join(dir, "parked")
	stop := make(chan struct{})
	swaps := 0
	var swapping sync.WaitGroup
	swapping.Go(func() {
		for {
			select {
			case <-stop:
				return
			default:
			}
			err := errors.Join(os.Rename(real, parked), os.Symlink("../outside", real))
			time.Sleep(50 * time.Microsecond)
			if err = errors.Join(err, os.Remove(real), os.Rename(parked, real)); err != nil {
				t.Errorf("the swap itself failed: %v", err)
				return
			}
			swaps++
			time.Sleep(200 * time.Microsecond)
		}
	})
	refusals, reads := 0, 0
	// By time, not by count: each write waits for the disk.
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); reads++ {
		content, _, _, err := f.Read("src/main.go", 0)
		if bytes.Contains(content, []byte(secret)) {
			t.Fatal("read a file outside")
		}
		if err != nil {
			refusals++
		}
		f.Edit("src/main.go", Digest([]byte(secret)), []byte("changed"))
		f.List("src", "", 0)
		if reads%20 == 0 {
			f.Create("src/new", []byte("changed"), false)
			f.Delete("src/new", "")
		}
	}
	close(stop)
	swapping.Wait()
	entries, _ := os.ReadDir(outside)
	content, _ := os.ReadFile(filepath.Join(outside, "main.go"))
	if len(entries) != 2 || string(content) != secret {
		t.Fatalf("something outside changed: %v %q", entries, content)
	}
	if swaps < 100 || refusals == 0 || refusals == reads {
		t.Errorf("the race did not happen: %d swaps, %d of %d reads refused", swaps, refusals, reads)
	}
	t.Logf("%d swaps, %d of %d reads refused", swaps, refusals, reads)
}

// The same one time, at the worst moment, and with a link to another directory of the workspace: no change
// goes through it.
func TestDirectorySwappedForLink(t *testing.T) {
	f, dir := tree(t)
	src, other := filepath.Join(dir, "src"), filepath.Join(dir, "other")
	content := []byte("package main\n")
	must(t, errors.Join(os.Mkdir(other, 0o755), os.WriteFile(filepath.Join(other, "main.go"), content, 0o644)))
	for what, use := range map[string]func() error{
		"delete": func() error { return f.Delete("src/main.go", Digest(content)) },
		"edit": func() error {
			_, _, _, err := f.Edit("src/main.go", Digest(content), []byte("changed"))
			return err
		},
		"create": func() error {
			_, err := f.Create("src/new", content, false)
			return err
		},
	} {
		swapped := 0
		f.meanwhile = func(name string) {
			if name == "src" {
				swapped++
				must(t, errors.Join(os.Rename(src, src+".old"), os.Symlink("other", src)))
			}
		}
		want(t, what, use(), domain.PathConflict)
		if swapped != 1 {
			t.Fatalf("%s: the directory was swapped %d times", what, swapped)
		}
		must(t, errors.Join(os.Remove(src), os.Rename(src+".old", src)))
	}
	entries, _ := os.ReadDir(other)
	if have, _ := os.ReadFile(filepath.Join(other, "main.go")); len(entries) != 1 || !bytes.Equal(have, content) {
		t.Errorf("something behind the link changed: %v %q", entries, have)
	}
}

// What somebody else writes at the path while a file is created or changed is not replaced. Between the
// last look of an edit and its rename nothing can help, as the package comment says.
func TestWriteBesideOthers(t *testing.T) {
	f, dir := tree(t)
	theirs := filepath.Join(dir, "theirs")
	for path, use := range map[string]func() error{
		"new": func() error {
			_, err := f.Create("new", []byte("ours"), false)
			return err
		},
		"src/main.go": func() error {
			_, _, _, err := f.Edit("src/main.go", Digest([]byte("package main\n")), []byte("ours"))
			return err
		},
	} {
		must(t, os.WriteFile(theirs, []byte("theirs"), 0o600))
		wrote := 0
		f.meanwhile = func(name string) {
			if name == filepath.Base(path) {
				wrote++
				must(t, os.Rename(theirs, filepath.Join(dir, path)))
			}
		}
		want(t, path, use(), domain.PathConflict)
		if have, _ := os.ReadFile(filepath.Join(dir, path)); wrote != 1 || string(have) != "theirs" {
			t.Errorf("%s: %q after %d changes of somebody else", path, have, wrote)
		}
	}
	for _, d := range []string{dir, filepath.Join(dir, "src")} {
		if left, err := filepath.Glob(filepath.Join(d, ".agentforge-*")); err != nil || len(left) > 0 {
			t.Errorf("temporary files are left: %v %v", left, err)
		}
	}
}

func TestConcurrentEdits(t *testing.T) {
	f, _ := tree(t)
	digest := Digest([]byte("package main\n"))
	var wg sync.WaitGroup
	var mu sync.Mutex
	won := 0
	for i := range 20 {
		wg.Go(func() {
			_, _, _, err := f.Edit("src/main.go", digest, []byte{byte(i)})
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				won++
			} else if !domain.Is(err, domain.ExpectedHashMismatch) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if won != 1 {
		t.Errorf("%d edits won", won)
	}
}

func TestLineCounts(t *testing.T) {
	for _, c := range []struct {
		old, new       string
		added, removed int
	}{
		{"", "", 0, 0}, {"", "a", 1, 0}, {"a\n", "", 0, 1}, {"a\nb\nc\n", "a\nx\nc\n", 1, 1}, {"a", "a\n", 1, 1},
		{"a\nb\nc\nd\n", "b\nx\nd\ne\n", 2, 2}, {"a\na\na\n", "a\na\n", 0, 1},
	} {
		if a, r := lines([]byte(c.old), []byte(c.new)); a != c.added || r != c.removed {
			t.Errorf("%q to %q: +%d -%d", c.old, c.new, a, r)
		}
	}
}

func TestNoInternalErrorForMissing(t *testing.T) {
	f, _ := tree(t)
	_, _, _, err := f.Read("nothing", 0)
	var e *domain.Error
	if !errors.As(err, &e) || e.Code != domain.NotFound || strings.Contains(e.Message, "nothing") && strings.Contains(e.Message, "/") {
		t.Errorf("%v", err)
	}
}

func FuzzNormalizePath(f *testing.F) {
	for _, s := range []string{"", "a/b", "../x", "/x", "a\\b", "a//b", "a/./b", "\xff", "ü/\u2024\u2024"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, path string) {
		if domain.CleanPath(path) != nil || path == "" {
			return
		}
		if !filepath.IsLocal(path) || filepath.Clean(path) != path || strings.ContainsAny(path, "\x00\\\n") || len(path) > 4096 {
			t.Errorf("%q is accepted", path)
		}
	})
}
