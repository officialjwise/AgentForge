package domain

import (
	"encoding/json"
	"os"
	"testing"
)

// Every code and prefix is in a registry that callers can read (packages/contracts).
func TestRegistries(t *testing.T) {
	read := func(name string, into any) {
		content, err := os.ReadFile("../../../../packages/contracts/" + name)
		if err == nil {
			err = json.Unmarshal(content, into)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	codes, ours := map[string]any{}, map[string]any{}
	read("errors/error-codes.v1.json", &codes)
	read("runtime/error-codes.v1.json", &ours)
	mine := []Code{DecisionRequired, CapabilityUnsatisfied, InvalidTransition, IsolationRequired, AttemptSuperseded, OutcomeUnknown,
		WorkspaceNotReady, PathOutside, PathConflict, SymlinkWriteDenied, FileTooLarge, ExpectedHashMismatch, LocalRootNotAuthorized}
	for _, c := range mine {
		if ours[string(c)] == nil {
			t.Errorf("%s is in no registry", c)
		}
	}
	if len(ours) != len(mine) {
		t.Errorf("the registry has %d codes and this code %d", len(ours), len(mine))
	}
	for _, c := range []Code{Invalid, Unauthenticated, Forbidden, NotFound, Conflict, PreconditionFailed, KeyReused, PolicyDenied,
		BackendUnavailable, DependencyUnavailable, Internal} {
		if codes[string(c)] == nil {
			t.Errorf("%s is not in the shared registry", c)
		}
	}
	var prefixes struct {
		Prefixes []struct{ Prefix Prefix }
	}
	read("runtime/id-prefixes.v1.json", &prefixes)
	want := map[Prefix]bool{Process: true, Cleanup: true, LocalAuthorization: true}
	for _, p := range prefixes.Prefixes {
		delete(want, p.Prefix)
	}
	if len(want) > 0 {
		t.Errorf("prefixes are missing: %v", want)
	}
}
