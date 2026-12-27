package store

// Counter names one plain number of what this process has stored (prompt 04 section 2.1). It carries
// no tenant and no run, and begins at 0 with the process.
type Counter int

const (
	RunsAccepted Counter = iota
	RunsResumed
	RunsClosed
	RunsUnknown // Their outcome is unknown.
	Cancellations
	Cleanups       // Reports about runs and workspaces.
	CleanupsFailed // Something could not be removed.
	counters
)

var counterNames = [counters]string{
	"runs_accepted", "runs_resumed", "runs_closed", "runs_unknown", "cancellations", "cleanups", "cleanups_failed",
}

func (c Counter) String() string { return counterNames[c] }

// Count adds one if the transaction is committed, and nothing otherwise.
func (tx *Tx) Count(c Counter) { tx.counts[c]++ }

// Counts returns the numbers by counter.
func (s *Store) Counts() (all [counters]int64) {
	for c := range all {
		all[c] = s.counts[c].Load()
	}
	return all
}
