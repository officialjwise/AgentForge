package domain

import (
	"slices"
	"time"
)

// Isolation is how a backend separates a run from its host and from other runs.
type Isolation string

const (
	TrustedLocalNone Isolation = "trusted_local_none"
	Container        Isolation = "container"
	ContainerGVisor  Isolation = "container_gvisor"
	VM               Isolation = "vm"
	MicroVM          Isolation = "microvm"
)

var isolations = []Isolation{TrustedLocalNone, Container, ContainerGVisor, VM, MicroVM}

func (i Isolation) known() bool { return slices.Contains(isolations, i) }

// AtLeast compares two levels. An unknown level satisfies nothing.
func (i Isolation) AtLeast(other Isolation) bool {
	return i.known() && other.known() && slices.Index(isolations, i) >= slices.Index(isolations, other)
}

// Tenancy says who may share the machine of a backend (FR-RUN-009).
type Tenancy string

const (
	SharedHost       Tenancy = "shared_host"
	SingleTenantHost Tenancy = "single_tenant_host"
	DedicatedPool    Tenancy = "dedicated_pool"
)

// Status says how well a capability or a fact is known.
type Status string

const (
	Available   Status = "available"
	Missing     Status = "missing"
	Unsupported Status = "unsupported"
	NotVerified Status = "not_verified"
)

// Enforcement says what a backend does about a capability.
type Enforcement string

const (
	Enforced    Enforcement = "enforced"
	Advisory    Enforcement = "advisory"
	NotEnforced Enforcement = "none"
)

// Capability is one thing that a backend can or cannot do.
type Capability struct {
	Key         string      `json:"key"`
	Status      Status      `json:"status"`
	Enforcement Enforcement `json:"enforcement"`
	VerifiedAt  *time.Time  `json:"verified_at"`
	EvidenceRef string      `json:"evidence_ref"`
	Note        string      `json:"note"`
}

// Verified is a fact that placement depends on, with how well it is known.
type Verified[T ~string] struct {
	Value       T          `json:"value"`
	Status      Status     `json:"status"`
	VerifiedAt  *time.Time `json:"verified_at"`
	EvidenceRef string     `json:"evidence_ref"`
}

// ProfileRef names an entry of the compute profile catalogue, which 9C-1 builds (4A-F18).
type ProfileRef struct {
	ProfileID        string `json:"profile_id"`
	CatalogueVersion string `json:"catalogue_version"`
}

// CapabilityReport is what a backend says about itself (4A-F02,
// packages/contracts/runtime/capability-report.v1.schema.json).
type CapabilityReport struct {
	SchemaVersion      string              `json:"schema_version"`
	Capabilities       []Capability        `json:"capabilities"`
	Isolation          Verified[Isolation] `json:"isolation_level"`
	Tenancy            Verified[Tenancy]   `json:"tenancy"`
	Architecture       Verified[string]    `json:"architecture"`
	OS                 string              `json:"os"`
	Kernel             string              `json:"kernel"`
	MaxConcurrentRuns  int                 `json:"max_concurrent_runs"`
	Profiles           []ProfileRef        `json:"profiles"`
	GuaranteeStatement string              `json:"guarantee_statement"`
}

// Find returns a capability. One that the report does not name is not verified.
func (r CapabilityReport) Find(key string) Capability {
	for _, c := range r.Capabilities {
		if c.Key == key {
			return c
		}
	}
	return Capability{Key: key, Status: NotVerified, Enforcement: NotEnforced}
}

// Validate refuses a report that claims something it cannot mean.
func (r CapabilityReport) Validate() error {
	if r.SchemaVersion != "1.0" {
		return Errorf(Invalid, "unknown version of a capability report")
	}
	if !r.Isolation.Value.known() || !slices.Contains([]Tenancy{SharedHost, SingleTenantHost, DedicatedPool}, r.Tenancy.Value) ||
		r.Architecture.Value == "" || r.OS == "" || r.GuaranteeStatement == "" {
		return Errorf(Invalid, "a capability report names isolation, tenancy, architecture, system and guarantee")
	}
	if r.MaxConcurrentRuns < 1 || r.MaxConcurrentRuns > 10000 {
		return Errorf(Invalid, "max_concurrent_runs is out of range")
	}
	statuses := []Status{Available, Missing, Unsupported, NotVerified}
	if !slices.Contains(statuses, r.Isolation.Status) || !slices.Contains(statuses, r.Tenancy.Status) ||
		!slices.Contains(statuses, r.Architecture.Status) {
		return Errorf(Invalid, "unknown verification status")
	}
	seen := map[string]bool{}
	for _, c := range r.Capabilities {
		if c.Key == "" || seen[c.Key] || !slices.Contains(statuses, c.Status) ||
			!slices.Contains([]Enforcement{Enforced, Advisory, NotEnforced}, c.Enforcement) {
			return Errorf(Invalid, "capability %q is incomplete or repeated", c.Key)
		}
		if c.Enforcement == Enforced && c.Status != Available {
			return Errorf(Invalid, "capability %q cannot be enforced and %s", c.Key, c.Status)
		}
		seen[c.Key] = true
	}
	return nil
}

// Satisfies says whether a backend with this report may run this spec. Nothing is downgraded: what
// cannot be met is an error.
func (r CapabilityReport) Satisfies(s RunSpec) error {
	if s.RequiredIsolation != TrustedLocalNone || s.Trust != Trusted {
		if r.Isolation.Status != Available || !r.Isolation.Value.AtLeast(s.RequiredIsolation) ||
			!r.Isolation.Value.AtLeast(Container) {
			return Errorf(IsolationRequired, "the run needs %s isolation, which this backend does not have", s.RequiredIsolation)
		}
	}
	for _, l := range s.Limits.List() {
		if c := r.Find("limit." + l.Name); l.Required && (c.Status != Available || c.Enforcement != Enforced) {
			return Errorf(CapabilityUnsatisfied, "this backend cannot enforce the limit %s", l.Name)
		}
	}
	if s.Profile != nil && !slices.Contains(r.Profiles, *s.Profile) {
		return Errorf(CapabilityUnsatisfied, "this backend does not serve the compute profile")
	}
	return nil
}

// Selectable says whether the broker may choose this backend on its own. That needs isolation, and
// every fact that placement depends on has to be verified (FR-RUN-009). Trusted local execution is
// never chosen: somebody has to name it (FR-RUN-003).
func (r CapabilityReport) Selectable() bool {
	return r.Isolation.Value.AtLeast(Container) && r.Isolation.Status == Available &&
		r.Tenancy.Status == Available && r.Architecture.Status == Available
}
