// Package artifacts keeps the output of runs by its content (4A-F14). Whoever needs it holds a
// reference; which run it belongs to, its redaction state and its retention are in the database.
package artifacts

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"regexp"
	"strings"
	"syscall"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

var digest = regexp.MustCompile(`^sha256:[0-9a-f]{64}$`)

// Store is a folder with one part per tenant. Equal content of two tenants is stored twice, so that
// nobody learns from a store what another tenant has.
type Store struct{ root *os.Root }

// Open makes the folder if needed.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &Store{root}, nil
}

// Close releases the folder.
func (s *Store) Close() error { return s.root.Close() }

func place(tenant, sha string) (dir, name string, err error) {
	if _, err := domain.ParseID(domain.Tenant, tenant); err != nil {
		return "", "", err
	}
	if !digest.MatchString(sha) {
		return "", "", domain.Errorf(domain.Invalid, "this is not a content digest")
	}
	hash := strings.TrimPrefix(sha, "sha256:")
	return strings.ToLower(tenant) + "/" + hash[:2], hash[2:], nil
}

// Put stores content and returns a new reference to it.
func (s *Store) Put(tenant, mediaType string, content []byte) (domain.ArtifactRef, error) {
	ref := domain.ArtifactRef{
		ID: domain.NewID(domain.Artifact), SHA256: workspacefs.Digest(content), Size: uint64(len(content)), MediaType: mediaType,
	}
	dir, name, err := place(tenant, ref.SHA256)
	if err != nil {
		return ref, err
	}
	// What is there is read before it is trusted. A damaged one is replaced below.
	if info, err := s.root.Lstat(dir + "/" + name); err == nil && info.Mode().IsRegular() && info.Size() == int64(len(content)) {
		if there, err := s.root.ReadFile(dir + "/" + name); err == nil && bytes.Equal(there, content) {
			return ref, nil
		}
	}
	if _, err := s.root.Lstat(dir); err != nil {
		if err := s.root.MkdirAll(dir, 0o700); err != nil {
			return ref, err
		}
		if err := errors.Join(s.sync("."), s.sync(path.Dir(dir))); err != nil {
			return ref, err
		}
	}
	temporary := dir + "/." + rand.Text()
	if err := s.write(temporary, content); err != nil {
		return ref, errors.Join(err, s.root.Remove(temporary))
	}
	// Two writers of the same content replace one file by an equal one.
	if err := s.root.Rename(temporary, dir+"/"+name); err != nil {
		return ref, errors.Join(err, s.root.Remove(temporary))
	}
	return ref, s.sync(dir)
}

// PutAll stores everything that a reader has, without holding it in memory. Nothing is stored for one that
// is empty, and the size of the reference says so.
func (s *Store) PutAll(tenant, mediaType string, from io.Reader) (domain.ArtifactRef, error) {
	ref := domain.ArtifactRef{ID: domain.NewID(domain.Artifact), MediaType: mediaType}
	if _, err := domain.ParseID(domain.Tenant, tenant); err != nil {
		return ref, err
	}
	folder := strings.ToLower(tenant)
	if err := s.root.MkdirAll(folder, 0o700); err != nil {
		return ref, err
	}
	temporary := folder + "/." + rand.Text()
	f, err := s.root.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o400)
	if err != nil {
		return ref, err
	}
	hash := sha256.New()
	size, err := io.Copy(io.MultiWriter(f, hash), from)
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil || size == 0 {
		return ref, errors.Join(err, s.root.Remove(temporary))
	}
	ref.SHA256, ref.Size = "sha256:"+hex.EncodeToString(hash.Sum(nil)), uint64(size)
	dir, name, err := place(tenant, ref.SHA256)
	if err == nil {
		err = s.root.MkdirAll(dir, 0o700)
	}
	if err == nil {
		err = s.root.Rename(temporary, dir+"/"+name)
	}
	if err != nil {
		return ref, errors.Join(err, s.root.Remove(temporary))
	}
	return ref, errors.Join(s.sync("."), s.sync(folder), s.sync(dir))
}

// write makes a file and returns when its content is on disk. The name of it is not yet.
func (s *Store) write(name string, content []byte) error {
	f, err := s.root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o400)
	if err != nil {
		return err
	}
	_, err = f.Write(content)
	if err == nil {
		err = f.Sync()
	}
	return errors.Join(err, f.Close())
}

// sync returns when the names in a folder are on disk.
func (s *Store) sync(dir string) error {
	f, err := s.root.Open(dir)
	if err != nil {
		return err
	}
	return errors.Join(f.Sync(), f.Close())
}

// Check says whether a tenant and a digest are well formed.
func Check(tenant, sha string) error {
	_, _, err := place(tenant, sha)
	return err
}

// Get returns content of at most limit bytes and checks it against its digest.
func (s *Store) Get(tenant, sha string, limit int64) ([]byte, error) {
	dir, name, err := place(tenant, sha)
	if err != nil {
		return nil, err
	}
	file, err := s.root.OpenFile(dir+"/"+name, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, domain.Errorf(domain.NotFound, "there is no such artifact")
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	switch {
	case err != nil:
		return nil, err
	case !info.Mode().IsRegular():
		return nil, domain.Errorf(domain.Internal, "a stored artifact is not a file")
	case info.Size() > limit:
		return nil, domain.Errorf(domain.FileTooLarge, "the artifact has more than %d bytes", limit)
	}
	content, err := io.ReadAll(io.LimitReader(file, limit))
	if err != nil {
		return nil, err
	}
	if workspacefs.Digest(content) != sha {
		return nil, domain.Errorf(domain.Internal, "a stored artifact does not match its digest")
	}
	return content, nil
}
