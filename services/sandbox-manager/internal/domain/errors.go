package domain

import (
	"errors"
	"fmt"
)

// Code is a stable name for a refusal. Callers act on it, never on the message. The runtime's own
// codes are in packages/contracts/runtime/error-codes.v1.json, the others in the shared registry.
type Code string

const (
	Invalid               Code = "request.validation_failed"
	Unauthenticated       Code = "auth.unauthenticated"
	Forbidden             Code = "auth.forbidden"
	NotFound              Code = "resource.not_found"
	Conflict              Code = "resource.conflict"
	PreconditionFailed    Code = "precondition.failed"
	KeyReused             Code = "idempotency.key_reused"
	PolicyDenied          Code = "policy.denied"
	BackendUnavailable    Code = "backend.unavailable"
	DependencyUnavailable Code = "dependency.unavailable"
	Internal              Code = "internal.error"

	DecisionRequired       Code = "policy.decision_required"
	CapabilityUnsatisfied  Code = "backend.capability_unsatisfied"
	InvalidTransition      Code = "run.invalid_state_transition"
	IsolationRequired      Code = "run.isolation_required"
	AttemptSuperseded      Code = "run.attempt_superseded"
	OutcomeUnknown         Code = "run.outcome_unknown"
	WorkspaceNotReady      Code = "workspace.not_ready"
	PathOutside            Code = "workspace.path_outside"
	PathConflict           Code = "workspace.path_conflict"
	SymlinkWriteDenied     Code = "workspace.symlink_write_denied"
	FileTooLarge           Code = "workspace.file_too_large"
	ExpectedHashMismatch   Code = "workspace.expected_hash_mismatch"
	LocalRootNotAuthorized Code = "workspace.local_root_not_authorized"
)

// Error is a refusal that a caller may see. Its message holds no content of files or output, and no
// secret. The cause is for the log only.
type Error struct {
	Code    Code
	Message string
	Cause   error
}

func (e *Error) Error() string { return string(e.Code) + ": " + e.Message }
func (e *Error) Unwrap() error { return e.Cause }

// Errorf makes a refusal.
func Errorf(code Code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// Because adds the cause, for the log.
func (e *Error) Because(cause error) *Error {
	e.Cause = cause
	return e
}

// CodeOf is the code of an error, or internal.error for one that has none.
func CodeOf(err error) Code {
	var e *Error
	if errors.As(err, &e) {
		return e.Code
	}
	return Internal
}

// Is reports whether err is a refusal with this code.
func Is(err error, code Code) bool {
	var e *Error
	return errors.As(err, &e) && e.Code == code
}
