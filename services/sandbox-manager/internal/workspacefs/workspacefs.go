// Package workspacefs is the file API of a workspace (4A-F13). A path is refused, never repaired.
//
// Every access goes through os.Root, one component at a time, and each directory that is opened is
// compared with the one that was looked at. Writes never follow a symbolic link. Reads follow links
// that stay inside the workspace.
//
// The API confines its caller, not the processes of a run: something else that runs as the same user
// can change a file between the last check of an edit and the rename that completes it.
package workspacefs

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"runtime"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

const (
	// DefaultLimit is the most that one call reads or writes.
	DefaultLimit = 8 << 20
	defaultPage  = 100
	maxPage      = 1000
	maxLinks     = 40
)

// Type is what an entry is.
type Type string

const (
	File      Type = "file"
	Directory Type = "directory"
	Symlink   Type = "symlink"
	Other     Type = "other"
)

// Info describes an entry. SHA256 is set for files, when it was asked for.
type Info struct {
	Path       string
	Type       Type
	Size       int64
	SHA256     string
	ModifiedAt time.Time
	Target     string
	Links      int
}

// FS is the file API of one workspace.
type FS struct {
	root  *os.Root
	limit int64
	// One write at a time, so that two edits through this API never both match the same hash.
	writing sync.Mutex
	// meanwhile is nil, except in tests: they put in what somebody else does between a look at the entry
	// with this name and its use.
	meanwhile func(name string)
}

// New takes over root, which has to be the directory of the workspace. A limit of 0 is DefaultLimit.
func New(root *os.Root, limit int64) *FS {
	if limit <= 0 {
		limit = DefaultLimit
	}
	return &FS{root: root, limit: limit}
}

func (f *FS) between(name string) {
	if f.meanwhile != nil {
		f.meanwhile(name)
	}
}

// Close releases the directory.
func (f *FS) Close() error { return f.root.Close() }

// Digest is the text form of a content hash.
func Digest(content []byte) string {
	sum := sha256.Sum256(content)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// refused turns an error of the operating system into one for the caller, without its text.
func refused(err error) error {
	var known *domain.Error
	switch {
	case err == nil:
		return nil
	case errors.As(err, &known):
		return err
	case errors.Is(err, fs.ErrNotExist):
		return domain.Errorf(domain.NotFound, "there is nothing at this path").Because(err)
	case errors.Is(err, fs.ErrExist):
		return domain.Errorf(domain.PathConflict, "something exists at this path").Because(err)
	case errors.Is(err, fs.ErrPermission):
		return domain.Errorf(domain.Forbidden, "the operating system refuses access to this path").Because(err)
	case errors.Is(err, syscall.ENOTEMPTY):
		return domain.Errorf(domain.PathConflict, "the directory is not empty").Because(err)
	case errors.Is(err, syscall.ENOTDIR), errors.Is(err, syscall.EISDIR):
		return domain.Errorf(domain.PathConflict, "a file and a directory are confused").Because(err)
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT), errors.Is(err, syscall.EIO):
		return domain.Errorf(domain.Internal, "the file system failed").Because(err)
	}
	// What remains is a path that os.Root does not resolve, above all one that leads outside.
	return domain.Errorf(domain.PathOutside, "the path cannot be resolved inside the workspace").Because(err)
}

func changed() error {
	return domain.Errorf(domain.PathConflict, "the path changed while it was used")
}

func linked() error {
	return domain.Errorf(domain.SymlinkWriteDenied, "the path contains a symbolic link")
}

// exact refuses a name that the file system finds although it is stored in another spelling. macOS
// ignores case and Unicode normalization, so two different paths would mean one file.
func exact(dir *os.Root, name string) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	d, err := dir.Open(".")
	if err != nil {
		return err
	}
	defer d.Close()
	for {
		names, err := d.Readdirnames(1024)
		if slices.Contains(names, name) {
			return nil
		}
		if err == io.EOF {
			return domain.Errorf(domain.PathConflict, "a name that is spelled differently exists at this path")
		}
		if err != nil {
			return err
		}
	}
}

// look is Lstat with the exact name.
func look(dir *os.Root, name string) (fs.FileInfo, error) {
	info, err := dir.Lstat(name)
	if err != nil {
		return nil, err
	}
	return info, exact(dir, name)
}

// NameOf is the last component of a path. It is what List continues after.
func NameOf(path string) string { return path[strings.LastIndexByte(path, '/')+1:] }

func split(path string) []string {
	if path == "" {
		return nil
	}
	return strings.Split(path, "/")
}

// descend opens the directory at path without following any link. With create it makes what is
// missing.
func (f *FS) descend(path []string, create bool) (*os.Root, error) {
	dir, err := f.root.OpenRoot(".")
	if err != nil {
		return nil, err
	}
	for _, name := range path {
		next, err := f.step(dir, name, create)
		dir.Close()
		if err != nil {
			return nil, err
		}
		dir = next
	}
	return dir, nil
}

func (f *FS) step(dir *os.Root, name string, create bool) (*os.Root, error) {
	info, err := look(dir, name)
	if create && errors.Is(err, fs.ErrNotExist) {
		if err = dir.Mkdir(name, 0o755); err == nil || errors.Is(err, fs.ErrExist) {
			info, err = look(dir, name)
		}
	}
	if err != nil {
		return nil, err
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return nil, linked()
	}
	if !info.IsDir() {
		return nil, syscall.ENOTDIR
	}
	f.between(name)
	next, err := dir.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	if opened, err := next.Stat("."); err != nil || !os.SameFile(info, opened) {
		next.Close()
		return nil, changed()
	}
	return next, nil
}

// resolve replaces links that stay inside the workspace by what they point to.
func (f *FS) resolve(path string) ([]string, error) {
	todo, done, links := split(path), []string{}, 0
	for len(todo) > 0 {
		name := todo[0]
		todo = todo[1:]
		if name == "." || name == "" {
			continue
		}
		if name == ".." { // Only from a link: CleanPath refuses it in a request.
			if len(done) == 0 {
				return nil, domain.Errorf(domain.PathOutside, "a symbolic link leads outside the workspace")
			}
			done = done[:len(done)-1]
			continue
		}
		dir, err := f.descend(done, false)
		if err != nil {
			return nil, err
		}
		info, err := look(dir, name)
		var target string
		if err == nil && info.Mode()&fs.ModeSymlink != 0 {
			target, err = dir.Readlink(name)
		}
		dir.Close()
		switch {
		case err != nil:
			return nil, err
		case info.Mode()&fs.ModeSymlink == 0:
			done = append(done, name)
		case strings.HasPrefix(target, "/"):
			return nil, domain.Errorf(domain.PathOutside, "a symbolic link leads outside the workspace")
		case links == maxLinks:
			return nil, domain.Errorf(domain.PathOutside, "too many symbolic links")
		default:
			links++
			todo = append(strings.Split(target, "/"), todo...)
		}
	}
	return done, nil
}

// open opens a regular file for reading and checks that it is the one that was looked at.
func open(dir *os.Root, name string) (*os.File, fs.FileInfo, error) {
	info, err := look(dir, name)
	if err != nil {
		return nil, nil, err
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return nil, nil, linked()
	}
	if !info.Mode().IsRegular() {
		return nil, nil, domain.Errorf(domain.PathConflict, "this is not a file")
	}
	// Without O_NONBLOCK a pipe that takes the place of the file would block for ever.
	file, err := dir.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		file.Close()
		return nil, nil, changed()
	}
	return file, opened, nil
}

// Read returns the content of a file, at most max bytes of it and never more than the limit. The
// digest is that of the whole file, so it is empty if the content is cut off.
func (f *FS) Read(path string, max int64) (content []byte, digest string, truncated bool, err error) {
	if err := domain.CleanPath(path); err != nil {
		return nil, "", false, err
	}
	if max <= 0 || max > f.limit {
		max = f.limit
	}
	real, err := f.resolve(path)
	if err != nil {
		return nil, "", false, refused(err)
	}
	if len(real) == 0 {
		return nil, "", false, refused(syscall.EISDIR)
	}
	dir, err := f.descend(real[:len(real)-1], false)
	if err != nil {
		return nil, "", false, refused(err)
	}
	defer dir.Close()
	file, _, err := open(dir, real[len(real)-1])
	if err != nil {
		return nil, "", false, refused(err)
	}
	defer file.Close()
	content, err = io.ReadAll(io.LimitReader(file, max+1))
	if err != nil {
		return nil, "", false, refused(err)
	}
	if int64(len(content)) > max {
		return content[:max], "", true, nil
	}
	return content, Digest(content), false, nil
}

// Stat describes an entry. A symbolic link at the end of the path is reported, not followed. A digest
// is made of files within the limit only.
func (f *FS) Stat(path string, withHash bool) (Info, error) {
	if err := domain.CleanPath(path); err != nil {
		return Info{}, err
	}
	if path == "" {
		info, err := f.root.Stat(".")
		if err != nil {
			return Info{}, refused(err)
		}
		return describe(nil, "", info), nil
	}
	parts := split(path)
	name := parts[len(parts)-1]
	parent, err := f.resolve(strings.Join(parts[:len(parts)-1], "/"))
	if err != nil {
		return Info{}, refused(err)
	}
	dir, err := f.descend(parent, false)
	if err != nil {
		return Info{}, refused(err)
	}
	defer dir.Close()
	info, err := look(dir, name)
	if err != nil {
		return Info{}, refused(err)
	}
	out := describe(dir, path, info)
	if withHash && out.Type == File {
		file, _, err := open(dir, name)
		if err != nil {
			return Info{}, refused(err)
		}
		defer file.Close()
		h := sha256.New()
		n, err := io.Copy(h, io.LimitReader(file, f.limit+1))
		if err != nil {
			return Info{}, refused(err)
		}
		if n > f.limit {
			return Info{}, domain.Errorf(domain.FileTooLarge, "a digest is made of files up to %d bytes", f.limit)
		}
		out.SHA256 = "sha256:" + hex.EncodeToString(h.Sum(nil))
	}
	return out, nil
}

func describe(dir *os.Root, path string, info fs.FileInfo) Info {
	out := Info{Path: strings.ToValidUTF8(path, "\uFFFD"), Type: Other, ModifiedAt: info.ModTime().UTC(), Links: links(info)}
	switch mode := info.Mode(); {
	case mode.IsRegular():
		out.Type, out.Size = File, info.Size()
	case mode.IsDir():
		out.Type = Directory
	case mode&fs.ModeSymlink != 0:
		out.Type = Symlink
		if target, err := dir.Readlink(info.Name()); err == nil {
			out.Target = strings.ToValidUTF8(target, "\uFFFD")
		}
	}
	return out
}

func links(info fs.FileInfo) int {
	if s, ok := info.Sys().(*syscall.Stat_t); ok {
		return int(s.Nlink)
	}
	return 1
}

// List returns the entries of a directory by name, those after the given one. More says that there
// are others.
func (f *FS) List(path, after string, limit int) (entries []Info, more bool, err error) {
	if err := domain.CleanPath(path); err != nil {
		return nil, false, err
	}
	if limit <= 0 {
		limit = defaultPage
	}
	limit = min(limit, maxPage)
	real, err := f.resolve(path)
	if err != nil {
		return nil, false, refused(err)
	}
	dir, err := f.descend(real, false)
	if err != nil {
		return nil, false, refused(err)
	}
	defer dir.Close()
	d, err := dir.Open(".")
	if err != nil {
		return nil, false, refused(err)
	}
	defer d.Close()
	names, err := d.Readdirnames(-1)
	if err != nil {
		return nil, false, refused(err)
	}
	// By the name that is shown, or a page would not continue where the last one ended.
	shown := func(name string) string { return strings.ToValidUTF8(name, "\uFFFD") }
	slices.SortFunc(names, func(a, b string) int { return strings.Compare(shown(a), shown(b)) })
	for _, name := range names {
		if shown(name) <= after {
			continue
		}
		if len(entries) == limit {
			return entries, true, nil
		}
		info, err := dir.Lstat(name)
		if errors.Is(err, fs.ErrNotExist) {
			continue // It went away since the names were read.
		}
		if err != nil {
			return nil, false, refused(err)
		}
		full := name
		if path != "" {
			full = path + "/" + name
		}
		entries = append(entries, describe(dir, full, info))
	}
	return entries, false, nil
}

// write puts content into a new temporary file of the directory and returns its name.
func write(dir *os.Root, content []byte, mode fs.FileMode) (name string, err error) {
	name = ".agentforge-" + rand.Text() + ".tmp"
	file, err := dir.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return "", err
	}
	_, err = file.Write(content)
	if err == nil {
		err = file.Chmod(mode)
	}
	if err == nil {
		err = file.Sync()
	}
	if err = errors.Join(err, file.Close()); err != nil {
		dir.Remove(name)
		return "", err
	}
	return name, nil
}

func flush(dir *os.Root) error {
	d, err := dir.Open(".")
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// target opens the directory of a path that is written to.
func (f *FS) target(path string, create bool) (*os.Root, string, error) {
	if err := domain.CleanPath(path); err != nil {
		return nil, "", err
	}
	if path == "" {
		return nil, "", domain.Errorf(domain.PathConflict, "this is the workspace itself")
	}
	parts := split(path)
	dir, err := f.descend(parts[:len(parts)-1], create)
	return dir, parts[len(parts)-1], refused(err)
}

// Create writes a file that does not exist yet, all of it or nothing.
func (f *FS) Create(path string, content []byte, parents bool) (digest string, err error) {
	if int64(len(content)) > f.limit {
		return "", domain.Errorf(domain.FileTooLarge, "at most %d bytes can be written", f.limit)
	}
	f.writing.Lock()
	defer f.writing.Unlock()
	dir, name, err := f.target(path, parents)
	if err != nil {
		return "", err
	}
	defer dir.Close()
	if info, err := dir.Lstat(name); err == nil {
		if info.Mode()&fs.ModeSymlink != 0 {
			return "", linked()
		}
		return "", refused(fs.ErrExist)
	}
	temporary, err := write(dir, content, 0o644)
	if err != nil {
		return "", refused(err)
	}
	defer dir.Remove(temporary)
	f.between(name)
	// A link, unlike a rename, fails if something has appeared at the path.
	if err := dir.Link(temporary, name); err != nil {
		return "", refused(err)
	}
	return Digest(content), refused(flush(dir))
}

// Edit replaces the content of a file whose current content has the expected digest.
func (f *FS) Edit(path, expected string, content []byte) (digest string, added, removed int, err error) {
	fail := func(err error) (string, int, int, error) { return "", 0, 0, refused(err) }
	if int64(len(content)) > f.limit {
		return fail(domain.Errorf(domain.FileTooLarge, "at most %d bytes can be written", f.limit))
	}
	f.writing.Lock()
	defer f.writing.Unlock()
	dir, name, err := f.target(path, false)
	if err != nil {
		return fail(err)
	}
	defer dir.Close()
	old, before, err := f.current(dir, name, expected)
	if err != nil {
		return fail(err)
	}
	if links(before) > 1 {
		return fail(domain.Errorf(domain.PathConflict, "the file has several hard links"))
	}
	temporary, err := write(dir, content, before.Mode().Perm())
	if err != nil {
		return fail(err)
	}
	f.between(name)
	now, err := dir.Lstat(name)
	if err != nil || !os.SameFile(before, now) || now.Size() != before.Size() || !now.ModTime().Equal(before.ModTime()) || links(now) > 1 {
		dir.Remove(temporary)
		return fail(changed())
	}
	if err := dir.Rename(temporary, name); err != nil {
		dir.Remove(temporary)
		return fail(err)
	}
	added, removed = lines(old, content)
	return Digest(content), added, removed, refused(flush(dir))
}

// current reads a file and compares its digest.
func (f *FS) current(dir *os.Root, name, expected string) ([]byte, fs.FileInfo, error) {
	file, info, err := open(dir, name)
	if err != nil {
		return nil, nil, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, f.limit+1))
	if err != nil {
		return nil, nil, err
	}
	if int64(len(content)) > f.limit {
		return nil, nil, domain.Errorf(domain.FileTooLarge, "the file has more than %d bytes", f.limit)
	}
	if Digest(content) != expected {
		return nil, nil, domain.Errorf(domain.ExpectedHashMismatch, "the file does not have the expected content")
	}
	return content, info, nil
}

// Delete removes a file, a symbolic link (not what it points to) or an empty directory. An expected
// digest, if given, has to match.
func (f *FS) Delete(path, expected string) error {
	f.writing.Lock()
	defer f.writing.Unlock()
	dir, name, err := f.target(path, false)
	if err != nil {
		return err
	}
	defer dir.Close()
	if _, err := look(dir, name); err != nil {
		return refused(err)
	}
	if expected != "" {
		if _, _, err := f.current(dir, name, expected); err != nil {
			return refused(err)
		}
	}
	if err := dir.Remove(name); err != nil {
		return refused(err)
	}
	return refused(flush(dir))
}

// The most cells of the comparison table, 4 MiB at 4 bytes each row pair: some milliseconds.
const maxCells = 4 << 20

// lines counts what an edit adds and removes. Between the first and the last changed line it looks
// for the longest common subsequence. If that part is very large, all of it counts as replaced.
func lines(old, new []byte) (added, removed int) {
	a, b := bytes.SplitAfter(old, []byte("\n")), bytes.SplitAfter(new, []byte("\n"))
	a, b = slices.DeleteFunc(a, empty), slices.DeleteFunc(b, empty)
	for len(a) > 0 && len(b) > 0 && bytes.Equal(a[0], b[0]) {
		a, b = a[1:], b[1:]
	}
	for len(a) > 0 && len(b) > 0 && bytes.Equal(a[len(a)-1], b[len(b)-1]) {
		a, b = a[:len(a)-1], b[:len(b)-1]
	}
	common := 0
	if len(a)*len(b) <= maxCells {
		row := make([]int, len(b)+1)
		for _, x := range a {
			diagonal := 0
			for j, y := range b {
				above := row[j+1]
				if bytes.Equal(x, y) {
					row[j+1] = diagonal + 1
				} else {
					row[j+1] = max(above, row[j])
				}
				diagonal = above
			}
		}
		common = row[len(b)]
	}
	return len(b) - common, len(a) - common
}

func empty(line []byte) bool { return len(line) == 0 }
