package local

import (
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend/attemptlog"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/supervisor"
)

// What the supervisor could not see, or what still held an output open, reaches the cleanup report on every
// system. Where nobody sees a process that has left the group, the report always says that one may be left.
func TestMayBeLeft(t *testing.T) {
	for name, c := range map[string]struct {
		details *domain.ExitDetails
		want    bool
	}{
		"nothing is known": {nil, true},
		"all was seen":     {&domain.ExitDetails{}, !supervisor.SeesAll},
		"not all was seen": {&domain.ExitDetails{Unseen: true}, true},
		"an open output":   {&domain.ExitDetails{OutputHeld: true}, true},
	} {
		at := attemptlog.Attempt{Events: []domain.AttemptEvent{
			{Kind: domain.ProcessStarted, Process: "prc"}, {Kind: domain.ProcessExited, Process: "prc", Exit: &domain.Exit{Details: c.details}},
		}}
		if got := mayBeLeft(at); got != c.want {
			t.Errorf("%s: %v", name, got)
		}
	}
}
