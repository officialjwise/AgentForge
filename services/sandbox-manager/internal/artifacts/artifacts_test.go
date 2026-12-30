package artifacts

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

func TestStore(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(filepath.Join(dir, "artifacts"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	one, two := domain.NewID(domain.Tenant), domain.NewID(domain.Tenant)
	first, err := s.Put(one, "text/plain", []byte("output"))
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.Put(one, "text/plain", []byte("output"))
	if err != nil || first.ID == second.ID || first.SHA256 != second.SHA256 || first.Size != 6 {
		t.Errorf("%+v %+v %v", first, second, err)
	}
	if content, err := s.Get(one, first.SHA256, 1<<20); err != nil || string(content) != "output" {
		t.Errorf("%q %v", content, err)
	}
	if content, err := s.Get(one, first.SHA256, 6); err != nil || string(content) != "output" {
		t.Errorf("exactly the limit: %q %v", content, err)
	}
	if _, err := s.Get(one, first.SHA256, 5); !domain.Is(err, domain.FileTooLarge) {
		t.Errorf("one byte over the limit: %v", err)
	}
	if _, err := s.Get(two, first.SHA256, 1<<20); !domain.Is(err, domain.NotFound) {
		t.Errorf("another tenant: %v", err)
	}
	for _, bad := range [][2]string{{"../x", first.SHA256}, {one, "sha256:../../x"}, {one, first.SHA256[7:]}, {one, ""}} {
		if _, err := s.Get(bad[0], bad[1], 1<<20); !domain.Is(err, domain.Invalid) {
			t.Errorf("%v: %v", bad, err)
		}
	}
	files, _ := filepath.Glob(filepath.Join(dir, "artifacts", one, "*", "*"))
	if len(files) != 1 {
		t.Fatalf("%v", files)
	}
	if err := os.Chmod(files[0], 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(files[0], []byte("altered"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(one, first.SHA256, 1<<20); !domain.Is(err, domain.Internal) {
		t.Errorf("altered content: %v", err)
	}
}

// Content that is damaged is not taken for what it should be when it is stored again.
func TestDamagedContentIsReplaced(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	tenant := domain.NewID(domain.Tenant)
	for name, damage := range map[string]string{"cut off": "out", "altered": "OUTPUT", "empty": ""} {
		ref, err := s.Put(tenant, "text/plain", []byte("output"))
		if err != nil {
			t.Fatal(err)
		}
		files, _ := filepath.Glob(filepath.Join(dir, tenant, "*", "*"))
		if len(files) != 1 {
			t.Fatalf("%v", files)
		}
		if err := errors.Join(os.Chmod(files[0], 0o600), os.WriteFile(files[0], []byte(damage), 0o600)); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Get(tenant, ref.SHA256, 1<<20); err == nil {
			t.Errorf("%s: the damage is not noticed", name)
		}
		if _, err := s.Put(tenant, "text/plain", []byte("output")); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if content, err := s.Get(tenant, ref.SHA256, 1<<20); err != nil || string(content) != "output" {
			t.Errorf("%s: %q %v", name, content, err)
		}
	}
}

// torn is a reader that fails in the middle.
type torn struct{ read bool }

func (r *torn) Read(p []byte) (int, error) {
	if r.read {
		return 0, errors.New("torn")
	}
	r.read = true
	return copy(p, "half"), nil
}

func TestPutAll(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	tenant := domain.NewID(domain.Tenant)
	large := strings.Repeat("0123456789", 50000)
	whole, err := s.PutAll(tenant, "text/plain", strings.NewReader(large))
	if err != nil {
		t.Fatal(err)
	}
	same, err := s.Put(tenant, "text/plain", []byte(large))
	if err != nil || whole.SHA256 != same.SHA256 || whole.Size != same.Size || whole.ID == same.ID {
		t.Errorf("%+v %+v %v", whole, same, err)
	}
	if content, err := s.Get(tenant, whole.SHA256, 1<<20); err != nil || string(content) != large {
		t.Errorf("%d bytes, %v", len(content), err)
	}
	if empty, err := s.PutAll(tenant, "text/plain", strings.NewReader("")); err != nil || empty.Size != 0 || empty.SHA256 != "" {
		t.Errorf("nothing: %+v %v", empty, err)
	}
	if _, err := s.PutAll(tenant, "text/plain", &torn{}); err == nil {
		t.Error("half of something was stored")
	}
	if _, err := s.PutAll("../x", "text/plain", strings.NewReader("x")); !domain.Is(err, domain.Invalid) {
		t.Errorf("a tenant that is none: %v", err)
	}
	left, _ := filepath.Glob(filepath.Join(dir, "*", ".*"))
	files, _ := filepath.Glob(filepath.Join(dir, "*", "*", "*"))
	if len(left) != 0 || len(files) != 1 {
		t.Errorf("left behind: %v, stored: %v", left, files)
	}
}
