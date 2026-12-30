// Package statemachine holds the transition tables of docs/architecture/runtime-state-machines.md.
// Guards that need data are in the broker; what is here is which transition exists at all.
package statemachine

import (
	"slices"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

// None is the state of something that does not exist yet.
const None = ""

// RunState is the state of a run.
type RunState string

const (
	RunAccepted       RunState = "accepted"
	RunProvisioning   RunState = "provisioning"
	RunReady          RunState = "ready"
	RunRunning        RunState = "running"
	RunStopping       RunState = "stopping"
	RunExited         RunState = "exited"
	RunLost           RunState = "lost"
	RunReconciling    RunState = "reconciling"
	RunUnknownOutcome RunState = "unknown_outcome"
	RunFailed         RunState = "failed"
	RunCleaningUp     RunState = "cleaning_up"
	RunClosed         RunState = "closed"
)

// Active says whether a worker may hold the run now. These runs count against the limits.
func (s RunState) Active() bool {
	return slices.Contains([]RunState{RunProvisioning, RunReady, RunRunning, RunStopping, RunLost, RunReconciling}, s)
}

// AttemptState is the state of an attempt.
type AttemptState string

const (
	AttemptCreated        AttemptState = "created"
	AttemptDispatched     AttemptState = "dispatched"
	AttemptStarted        AttemptState = "started"
	AttemptFinished       AttemptState = "finished"
	AttemptLost           AttemptState = "lost"
	AttemptUnknownOutcome AttemptState = "unknown_outcome"
	AttemptNotStarted     AttemptState = "not_started"
)

// Terminal says whether the attempt has come to an end, so that the run can have another one. After an
// unknown outcome the true end can still become known (A11).
func (s AttemptState) Terminal() bool {
	return s == AttemptFinished || s == AttemptUnknownOutcome || s == AttemptNotStarted
}

// WorkspaceState is the state of a workspace.
type WorkspaceState string

const (
	WorkspaceRequested    WorkspaceState = "requested"
	WorkspaceProvisioning WorkspaceState = "provisioning"
	WorkspaceReady        WorkspaceState = "ready"
	WorkspaceInUse        WorkspaceState = "in_use"
	WorkspaceIdle         WorkspaceState = "idle"
	WorkspaceTerminating  WorkspaceState = "terminating"
	WorkspaceTerminated   WorkspaceState = "terminated"
	WorkspaceFailed       WorkspaceState = "failed"
	WorkspaceQuarantined  WorkspaceState = "quarantined"
)

// Usable says whether files can be worked with and runs started.
func (s WorkspaceState) Usable() bool {
	return s == WorkspaceReady || s == WorkspaceInUse || s == WorkspaceIdle
}

// Rule is one row of a table: its name in the document, where it starts and where it ends.
type Rule[S ~string] struct {
	Name string
	From []S
	To   S
}

// Table is one machine.
type Table[S ~string] struct {
	machine string
	rules   []Rule[S]
}

// Rules are the rows in the order of the document.
func (t Table[S]) Rules() []Rule[S] { return t.rules }

// Next applies the named rule to a state, or refuses and changes nothing.
func (t Table[S]) Next(rule string, from S) (S, error) {
	for _, r := range t.rules {
		if r.Name == rule && slices.Contains(r.From, from) {
			return r.To, nil
		}
	}
	return from, domain.Errorf(domain.InvalidTransition, "a %s in state %q does not allow this (%s)", t.machine, from, rule)
}

// Allows says whether the rule starts in this state.
func (t Table[S]) Allows(rule string, from S) bool {
	_, err := t.Next(rule, from)
	return err == nil
}

// Run is section 1.
var Run = Table[RunState]{"run", []Rule[RunState]{
	{"R1", []RunState{None}, RunAccepted},
	{"R2", []RunState{RunAccepted}, RunProvisioning},
	{"R3", []RunState{RunAccepted}, RunFailed},
	{"R4", []RunState{RunProvisioning}, RunReady},
	{"R5", []RunState{RunProvisioning, RunReady}, RunFailed},
	{"R6", []RunState{RunReady}, RunRunning},
	{"R7", []RunState{RunProvisioning, RunReady, RunRunning}, RunStopping},
	{"R8", []RunState{RunRunning}, RunExited},
	{"R9", []RunState{RunStopping}, RunExited},
	{"R10", []RunState{RunProvisioning, RunReady, RunRunning, RunStopping}, RunLost},
	{"R11", []RunState{RunLost}, RunReconciling},
	{"R12", []RunState{RunReconciling}, RunExited},
	{"R13", []RunState{RunReconciling}, RunRunning},
	{"R14", []RunState{RunReconciling}, RunUnknownOutcome},
	{"R15", []RunState{RunExited, RunFailed, RunUnknownOutcome}, RunCleaningUp},
	{"R16", []RunState{RunCleaningUp}, RunClosed},
	{"R17", []RunState{RunClosed}, RunAccepted},
	{"R18", []RunState{RunAccepted}, RunExited},
	{"R19", []RunState{RunReconciling}, RunFailed},
	{"R20", []RunState{RunReconciling}, RunStopping},
	{"R21", []RunState{RunReconciling}, RunReady},
	{"R22", []RunState{RunUnknownOutcome}, RunExited},
	{"R23", []RunState{RunUnknownOutcome}, RunClosed},
}}

// Attempt is section 2.
var Attempt = Table[AttemptState]{"attempt", []Rule[AttemptState]{
	{"A1", []AttemptState{None}, AttemptCreated},
	{"A2", []AttemptState{AttemptCreated}, AttemptDispatched},
	{"A3", []AttemptState{AttemptDispatched}, AttemptStarted},
	{"A4", []AttemptState{AttemptCreated, AttemptDispatched, AttemptLost}, AttemptNotStarted},
	{"A5", []AttemptState{AttemptStarted}, AttemptFinished},
	{"A6", []AttemptState{AttemptDispatched, AttemptStarted}, AttemptLost},
	{"A7", []AttemptState{AttemptLost}, AttemptStarted},
	{"A8", []AttemptState{AttemptLost}, AttemptFinished},
	{"A9", []AttemptState{AttemptLost}, AttemptUnknownOutcome},
	{"A10", []AttemptState{AttemptLost}, AttemptDispatched},
	{"A11", []AttemptState{AttemptUnknownOutcome}, AttemptFinished},
}}

// Workspace is section 3.
var Workspace = Table[WorkspaceState]{"workspace", []Rule[WorkspaceState]{
	{"W1", []WorkspaceState{None}, WorkspaceRequested},
	{"W2", []WorkspaceState{WorkspaceRequested}, WorkspaceProvisioning},
	{"W3", []WorkspaceState{WorkspaceProvisioning}, WorkspaceReady},
	{"W4", []WorkspaceState{WorkspaceProvisioning}, WorkspaceFailed},
	{"W5", []WorkspaceState{WorkspaceReady, WorkspaceIdle}, WorkspaceInUse},
	{"W6", []WorkspaceState{WorkspaceInUse}, WorkspaceIdle},
	{"W7", []WorkspaceState{WorkspaceIdle}, WorkspaceTerminating},
	{"W8", []WorkspaceState{WorkspaceReady}, WorkspaceTerminating},
	{"W9", []WorkspaceState{WorkspaceTerminating}, WorkspaceTerminated},
	{"W10", []WorkspaceState{WorkspaceRequested, WorkspaceProvisioning, WorkspaceReady, WorkspaceInUse,
		WorkspaceIdle, WorkspaceTerminating, WorkspaceFailed}, WorkspaceQuarantined},
	{"W11", []WorkspaceState{WorkspaceQuarantined}, WorkspaceIdle},
	{"W12", []WorkspaceState{WorkspaceFailed}, WorkspaceTerminating},
	{"W13", []WorkspaceState{WorkspaceRequested}, WorkspaceFailed},
	{"W14", []WorkspaceState{WorkspaceTerminating}, WorkspaceFailed},
	{"W15", []WorkspaceState{WorkspaceQuarantined}, WorkspaceFailed},
	{"W16", []WorkspaceState{WorkspaceQuarantined}, WorkspaceInUse},
}}

// attemptRules says which rule of the attempt belongs to a rule of the run (section 2, column
// "Trigger"). R9 depends on whether the process had started.
var attemptRules = map[string][]string{
	"R1": {"A1"}, "R2": {"A2"}, "R3": {"A4"}, "R5": {"A4"}, "R6": {"A3"}, "R8": {"A5"},
	"R9": {"A5", "A4"}, "R10": {"A6"}, "R12": {"A8"}, "R13": {"A7"}, "R14": {"A9"},
	"R17": {"A1"}, "R18": {"A4"}, "R19": {"A4"}, "R20": {"A7"}, "R21": {"A10"}, "R22": {"A11"},
}

// AttemptFor applies to the attempt what a rule of the run means for it.
func AttemptFor(runRule string, from AttemptState) (AttemptState, error) {
	rules, ok := attemptRules[runRule]
	if !ok {
		return from, nil
	}
	var err error
	for _, rule := range rules {
		var to AttemptState
		if to, err = Attempt.Next(rule, from); err == nil {
			return to, nil
		}
	}
	return from, err
}
