package artifacts

import (
	"errors"
	"os"
	"path/filepath"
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
	if content, err := s.Get(one, first.SHA256); err != nil || string(content) != "output" {
		t.Errorf("%q %v", content, err)
	}
	if _, err := s.Get(two, first.SHA256); !domain.Is(err, domain.NotFound) {
		t.Errorf("another tenant: %v", err)
	}
	for _, bad := range [][2]string{{"../x", first.SHA256}, {one, "sha256:../../x"}, {one, first.SHA256[7:]}, {one, ""}} {
		if _, err := s.Get(bad[0], bad[1]); !domain.Is(err, domain.Invalid) {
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
	if _, err := s.Get(one, first.SHA256); !domain.Is(err, domain.Internal) {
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
		if _, err := s.Get(tenant, ref.SHA256); err == nil {
			t.Errorf("%s: the damage is not noticed", name)
		}
		if _, err := s.Put(tenant, "text/plain", []byte("output")); err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if content, err := s.Get(tenant, ref.SHA256); err != nil || string(content) != "output" {
			t.Errorf("%s: %q %v", name, content, err)
		}
	}
}
