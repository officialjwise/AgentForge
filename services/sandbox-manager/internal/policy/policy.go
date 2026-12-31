// Package policy is where the broker learns whether it may act. Phase 5A builds the service that
// decides. Until then StaticDevVerifier reads decisions from files, in dev and test only.
package policy

import (
	"context"
	"errors"
	"io/fs"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/canon"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// Action is what a decision is about.
type Action string

const (
	StartRun        Action = "runtime.run.start"        // Resource: the workspace.
	ResumeRun       Action = "runtime.run.resume"       // Resource: the run.
	SettleRun       Action = "runtime.run.settle"       // Resource: the run. Only a person can ask for it.
	CreateWorkspace Action = "runtime.workspace.create" // Resource: the project.
	AuthorizeRoot   Action = "runtime.root.authorize"   // Resource: the backend.
)

// Request is what the broker is about to do.
type Request struct {
	Ref      string
	Tenant   string // Of the authenticated caller.
	Action   Action
	Resource string
	// Hash is over everything that the action depends on. For runs it is the spec_hash.
	Hash string
}

// Grant is what follows from a decision that allows the request. Who acts, for which project and in
// which mode comes from here and never from a caller (4A-F05, FR-POL-004).
type Grant struct {
	Tenant, Project, Principal, Mode, ID string
	// Until is when the decision expires or the grant behind it ends, whichever comes first. A run that
	// has waited until then does not start any more. Nil is no end.
	Until *time.Time
	// AskedByPerson means that the principal asked for exactly this step, and not an agent for them. Only
	// whoever writes the decision can say so. Nothing that a calling service sends counts.
	AskedByPerson bool
	// Shell means that the decision allows a shell, and not only the program of the run (4B-F02).
	Shell bool
}

// ForCommand refuses a shell unless the decision says that one may run. The hash alone would not do: whoever
// decides sees that a script goes to a shell only if the decision has to say so.
func (g Grant) ForCommand(c domain.Command) error {
	if c.Mode == domain.ByShell && !g.Shell {
		return domain.Errorf(domain.PolicyDenied, "the decision does not allow a shell")
	}
	return nil
}

// OfPerson refuses a grant for a step that only a person may ask for, unless a person did.
func (g Grant) OfPerson() error {
	_, err := domain.ParseID(domain.User, g.Principal)
	agent := g.Mode == "agent" || g.Mode == "autonomous"
	// The modes in which a person takes each step. Any other word is refused, also one that is new.
	person := g.Mode == "ask" || g.Mode == "plan" || g.Mode == "edit"
	switch {
	case err != nil:
		return domain.Errorf(domain.PolicyDenied, "only a person can do this, and the decision names a service")
	case agent && g.AskedByPerson:
		return domain.Errorf(domain.PolicyDenied, "the decision contradicts itself: it says that the person asked, and that an agent acts")
	case agent:
		return domain.Errorf(domain.PolicyDenied, "only a person can do this, and the decision is for an agent")
	case !person:
		return domain.Errorf(domain.PolicyDenied, "only a person can do this, and the decision is for a mode in which none has to act")
	case !g.AskedByPerson:
		return domain.Errorf(domain.PolicyDenied, "the decision does not say that the person asked for this")
	}
	return nil
}

// DecisionVerifier checks a decision. It returns policy.decision_required if there is no valid one
// for exactly this request, and policy.denied if there is one that does not allow it.
type DecisionVerifier interface {
	Verify(ctx context.Context, r Request) (Grant, error)
}

// ProjectionHash hashes the parameters of an action that has no spec of its own.
func ProjectionHash(a Action, parameters map[string]any) (string, error) {
	c, err := canon.Canonicalize(parameters)
	if err != nil {
		return "", domain.Errorf(domain.Invalid, "the request cannot be hashed").Because(err)
	}
	return canon.Hash("agentforge/"+string(a)+"/v1", c), nil
}

// SettlementHash is what a decision to settle a run is bound to: the run, the attempt, what the person
// states and why, and what was known then.
func SettlementHash(run, attempt string, s domain.Statement, reason string, seenSeq uint64, seenReport string) (string, error) {
	return ProjectionHash(SettleRun, map[string]any{
		"run_id": run, "attempt_id": attempt, "statement": string(s), "reason": reason,
		"seen_seq": strconv.FormatUint(seenSeq, 10), "seen_cleanup_id": seenReport,
	})
}

// Document is a development decision: a decision.v1 and what it is bound to.
type Document struct {
	Decision struct {
		ID       string `json:"decision_id"`
		Effect   string `json:"effect"`
		Reason   string `json:"reason_code"`
		Policy   string `json:"policy_version"`
		Action   Action `json:"action"`
		Resource struct {
			Type   string `json:"type"`
			ID     string `json:"id"`
			Tenant string `json:"tenant_id"`
		} `json:"resource"`
		Obligations []string `json:"obligations"`
	} `json:"decision"`
	Binding struct {
		Hash      string     `json:"hash"`
		Project   string     `json:"project_id"`
		Principal string     `json:"principal_id"`
		Mode      string     `json:"mode"`
		Grant     string     `json:"grant_id"`
		Ends      *time.Time `json:"grant_ends_at"`
		Expires   time.Time  `json:"expires_at"`
		// AskedByPerson is the mark that the principal asked for this step in person.
		AskedByPerson bool `json:"asked_by_person,omitempty"`
		// Shell is the mark that a shell may run.
		Shell bool `json:"shell_allowed,omitempty"`
	} `json:"binding"`
}

// StaticDevVerifier reads <folder>/<decision>.json.
type StaticDevVerifier struct {
	folder string
	now    func() time.Time
}

// NewStaticDevVerifier refuses to exist outside dev and test.
func NewStaticDevVerifier(stage devfile.Stage, folder string) (*StaticDevVerifier, error) {
	if err := devfile.Allowed(stage); err != nil {
		return nil, err
	}
	if folder == "" {
		return nil, errors.New("a folder with decisions is needed")
	}
	return &StaticDevVerifier{folder: folder, now: time.Now}, nil
}

var mode = regexp.MustCompile(`^[a-z][a-z_]{0,31}$`)

func (v *StaticDevVerifier) Verify(_ context.Context, r Request) (Grant, error) {
	none := func(why string) (Grant, error) {
		return Grant{}, domain.Errorf(domain.DecisionRequired, "there is no valid decision for this: %s", why)
	}
	// The ID becomes a file name, so it is parsed first and written anew.
	id, err := domain.ParseID(domain.Decision, r.Ref)
	if err != nil {
		return none("the reference is not a decision")
	}
	ref := domain.FormatID(domain.Decision, id)
	var d Document
	if err := devfile.Read(filepath.Join(v.folder, ref+".json"), &d); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return none("it is unknown")
		}
		return Grant{}, domain.Errorf(domain.DecisionRequired, "the decision cannot be read").Because(err)
	}
	b := d.Binding
	switch {
	case d.Decision.ID != ref:
		return none("the document is another decision")
	case d.Decision.Resource.Tenant != r.Tenant:
		return none("it is unknown") // Of another tenant, which is not said.
	case d.Decision.Action != r.Action || d.Decision.Resource.ID != r.Resource:
		return none("it is about something else")
	case b.Hash == "" || b.Hash != r.Hash:
		return none("it is about other parameters")
	case !v.now().Before(b.Expires):
		return none("it has expired")
	case b.Ends != nil && !v.now().Before(*b.Ends):
		return none("its grant has ended")
	}
	if d.Decision.Effect != "allow" {
		return Grant{}, domain.Errorf(domain.PolicyDenied, "the decision does not allow this")
	}
	if len(d.Decision.Obligations) > 0 {
		// The runtime knows no obligation yet, and one that is not known must not be ignored.
		return Grant{}, domain.Errorf(domain.PolicyDenied, "the decision has an obligation that the runtime cannot meet")
	}
	if _, err := domain.ParseID(domain.Project, b.Project); err != nil {
		return none("it names no project")
	}
	_, user := domain.ParseID(domain.User, b.Principal)
	_, service := domain.ParseID(domain.Service, b.Principal)
	if user != nil && service != nil {
		return none("it names no principal")
	}
	if !mode.MatchString(b.Mode) || b.Grant == "" || len(b.Grant) > 64 {
		return none("it names no mode or no grant")
	}
	until := b.Expires
	if b.Ends != nil && b.Ends.Before(until) {
		until = *b.Ends
	}
	return Grant{
		Tenant: r.Tenant, Project: b.Project, Principal: b.Principal, Mode: b.Mode, ID: b.Grant, Until: &until, AskedByPerson: b.AskedByPerson,
		Shell: b.Shell,
	}, nil
}
