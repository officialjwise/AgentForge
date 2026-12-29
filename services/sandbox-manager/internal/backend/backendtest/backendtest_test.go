package backendtest_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/backendtest"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/fake"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/local"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
)

// This test program is also the supervisor of what it starts.
func TestMain(m *testing.M) {
	supervisor.Handle()
	os.Exit(m.Run())
}

func suite(t *testing.T, h backendtest.Harness) {
	for _, c := range backendtest.Cases() {
		t.Run(c.Name, func(t *testing.T) {
			if err := backendtest.Run(t.Context(), h, c); err != nil {
				t.Error(err)
			}
		})
	}
}

func TestFake(t *testing.T) {
	for _, isolation := range []domain.Isolation{domain.TrustedLocalNone, domain.Container} {
		t.Run(string(isolation), func(t *testing.T) {
			a, err := fake.New(t.TempDir(), fake.Report(isolation))
			if err != nil {
				t.Fatal(err)
			}
			defer a.Close()
			suite(t, backendtest.Harness{Adapter: a})
			for attempt, n := range a.Starts() {
				if n != 1 {
					t.Errorf("%s was started %d times", attempt, n)
				}
			}
		})
	}
}

func TestLocal(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a, err := local.New(local.Config{Stage: "test", State: t.TempDir(), Roots: []string{root}, Build: "test"})
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	suite(t, backendtest.Harness{Adapter: a, LocalRoot: root})
}
