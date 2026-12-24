// Package artifacts keeps the output of runs by its content (4A-F14). Whoever needs it holds a
// reference; which run it belongs to, its redaction state and its retention are in the database.
package artifacts

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"regexp"
	"strings"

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
	if _, err := s.root.Lstat(dir + "/" + name); err == nil {
		return ref, nil
	}
	if err := s.root.MkdirAll(dir, 0o700); err != nil {
		return ref, err
	}
	temporary := dir + "/." + rand.Text()
	if err := s.root.WriteFile(temporary, content, 0o400); err != nil {
		return ref, errors.Join(err, s.root.Remove(temporary))
	}
	// Two writers of the same content replace one file by an equal one.
	return ref, s.root.Rename(temporary, dir+"/"+name)
}

// Get returns content and checks it against its digest.
func (s *Store) Get(tenant, sha string) ([]byte, error) {
	dir, name, err := place(tenant, sha)
	if err != nil {
		return nil, err
	}
	content, err := s.root.ReadFile(dir + "/" + name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, domain.Errorf(domain.NotFound, "there is no such artifact")
	}
	if err != nil {
		return nil, err
	}
	if workspacefs.Digest(content) != sha {
		return nil, domain.Errorf(domain.Internal, "a stored artifact does not match its digest")
	}
	return content, nil
}
