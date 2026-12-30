// Package backend defines what every execution backend does. Local, Docker (4C) and remote backends
// (4D) implement Adapter, and internal/backend/backendtest is the suite that each of them has to pass.
package backend

import (
	"context"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// MaxPart is the size of the largest part of an output (4B-F09).
const MaxPart = 64 << 10

// Adapter is an execution backend. Errors are *domain.Error where the caller can act on them.
type Adapter interface {
	// Register says what this backend is. Repeating it changes nothing.
	Register(ctx context.Context) (domain.Registration, error)
	Capabilities(ctx context.Context) (domain.CapabilityReport, error)
	Health(ctx context.Context) (domain.Health, error)

	// CreateWorkspace is idempotent per workspace, and DestroyWorkspace always reports.
	CreateWorkspace(ctx context.Context, spec domain.WorkspaceSpec) error
	DestroyWorkspace(ctx context.Context, workspace string) (domain.CleanupReport, error)

	// StartRun is idempotent per attempt: for one that is known it answers with its state and starts
	// nothing. It refuses a token that is not higher than that of an earlier attempt of the run.
	StartRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error)
	// ResumeRun starts a new attempt after req.Previous, and refuses while that one has a process.
	ResumeRun(ctx context.Context, req domain.StartRequest) (domain.AttemptStatus, error)
	// CancelRun returns when the stop is on its way. The end comes as an event.
	CancelRun(ctx context.Context, req domain.CancelRequest) error
	Attempt(ctx context.Context, run, attempt string) (domain.AttemptStatus, error)

	// Events gives the events of an attempt from the given number on and follows them. The channel
	// closes when nothing can follow or ctx ends. Leaving it never stops the attempt.
	Events(ctx context.Context, run, attempt string, from uint64) (<-chan domain.AttemptEvent, error)
	Artifacts(ctx context.Context, run string) ([]domain.ArtifactRef, error)
	// Artifact gives the content that has a digest, if the tenant has it and it is not larger than MaxPart.
	Artifact(ctx context.Context, tenant, sha256 string) ([]byte, error)
	Files(workspace string) (Files, error)

	// Cleanup removes what the attempts of a run left behind, except artifacts. It is idempotent. While
	// an attempt has not ended it refuses with a conflict, and does so at once: the broker passes no
	// stop on to the run before it has the answer.
	Cleanup(ctx context.Context, run string) (domain.CleanupReport, error)
}

// Files is the file API of one workspace (4A-F13).
type Files interface {
	Read(ctx context.Context, path string, max int64) (content []byte, digest string, truncated bool, err error)
	List(ctx context.Context, path, after string, limit int) (entries []workspacefs.Info, more bool, err error)
	Stat(ctx context.Context, path string, withHash bool) (workspacefs.Info, error)
	Create(ctx context.Context, path string, content []byte, parents bool) (digest string, err error)
	Edit(ctx context.Context, path, expected string, content []byte) (digest string, added, removed int, err error)
	Delete(ctx context.Context, path, expected string) error
}

// DirectFiles is the file API of a workspace on this machine.
type DirectFiles struct{ FS *workspacefs.FS }

func (d DirectFiles) Read(_ context.Context, path string, max int64) ([]byte, string, bool, error) {
	return d.FS.Read(path, max)
}

func (d DirectFiles) List(_ context.Context, path, after string, limit int) ([]workspacefs.Info, bool, error) {
	return d.FS.List(path, after, limit)
}

func (d DirectFiles) Stat(_ context.Context, path string, withHash bool) (workspacefs.Info, error) {
	return d.FS.Stat(path, withHash)
}

func (d DirectFiles) Create(_ context.Context, path string, content []byte, parents bool) (string, error) {
	return d.FS.Create(path, content, parents)
}

func (d DirectFiles) Edit(_ context.Context, path, expected string, content []byte) (string, int, int, error) {
	return d.FS.Edit(path, expected, content)
}

func (d DirectFiles) Delete(_ context.Context, path, expected string) error {
	return d.FS.Delete(path, expected)
}
