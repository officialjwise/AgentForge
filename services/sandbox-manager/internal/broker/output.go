package broker

import (
	"context"
	"math"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/statemachine"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/workspacefs"
)

// OutputRequest asks for one of the outputs of an attempt.
type OutputRequest struct {
	Run string
	// Attempt may be empty. Then it is the newest one at the time of the call.
	Attempt string
	Stream  string
	From    uint64
	Follow  bool
}

// Piece is the next part of an output. It has content, or it says how many bytes are missing.
type Piece struct {
	Attempt string
	Offset  uint64
	Content []byte
	Missing uint64
	// Cut means that a limit was reached after this part.
	Cut bool
}

// Output gives what a program wrote from a position on, and follows it until nothing can come any more
// (4B-F14). The worker has stored each part before its event is there, so a reader who comes back goes on
// exactly where it was, also after a restart of the worker, and no program waits for a reader. At most one
// part is in memory for each reader, and nothing of the output is stored here.
func (b *Broker) Output(ctx context.Context, tenant string, q OutputRequest, send func(Piece) error) error {
	if devfile.Allowed(b.Stage) != nil {
		return domain.Errorf(domain.PolicyDenied, "redaction does not find every secret, so output is shown in dev and test only")
	}
	if q.Stream != "stdout" && q.Stream != "stderr" {
		return domain.Errorf(domain.Invalid, "name the output: stdout or stderr")
	}
	if q.From > math.MaxInt64 {
		return domain.Errorf(domain.Invalid, "from_byte is out of range")
	}
	defer b.tell(q.Run) // As in Events.
	position, seen := q.From, int64(0)
	for {
		// Asked for before reading, so that nothing between the two is missed.
		news := b.newsOf(q.Run)
		var a store.Attempt
		var part *store.Part
		var over bool
		err := b.Store.In(ctx, tenant, func(tx *store.Tx) error {
			// The run comes first: if it says that the attempt has ended, every part is there already.
			r, err := tx.Run(ctx, q.Run, false)
			if err != nil {
				return err
			}
			if a, err = attemptOf(ctx, tx, r, q.Attempt); err != nil {
				return err
			}
			over = settled(r, a)
			part, err = tx.Output(ctx, q.Run, a.ID, q.Stream, seen, position)
			if err == nil && part == nil {
				seen = max(seen, r.LastSeq)
			}
			return err
		})
		if err != nil {
			return err
		}
		q.Attempt = a.ID // It stays the same one if the run is resumed meanwhile.
		if part == nil {
			if over || !q.Follow {
				return nil
			}
			if err := b.pause(ctx, news); err != nil {
				return err
			}
			continue
		}
		seen = part.Seq
		end := part.Offset + part.Length
		if end < part.Offset || end > math.MaxInt64 {
			return domain.Errorf(domain.Internal, "the worker has recorded an impossible position")
		}
		// A part that could not be stored is marked as cut as well, and more may follow it.
		piece := Piece{Attempt: a.ID, Offset: max(position, part.Offset), Cut: part.Truncated && (part.Artifact != nil || part.Length == 0)}
		if end > piece.Offset {
			content, err := b.content(ctx, tenant, a, part)
			if err != nil {
				return err
			}
			if content == nil {
				piece.Missing = end - piece.Offset
			} else {
				piece.Content = content[piece.Offset-part.Offset:]
			}
		} else if !piece.Cut {
			continue
		}
		if err := send(piece); err != nil {
			return err
		}
		position = max(position, end)
	}
}

func attemptOf(ctx context.Context, tx *store.Tx, r store.Run, id string) (store.Attempt, error) {
	if id == "" || id == r.Last.ID {
		return r.Last, nil
	}
	if _, err := domain.ParseID(domain.Attempt, id); err != nil {
		return store.Attempt{}, err
	}
	all, err := tx.Attempts(ctx, r.ID)
	if err != nil {
		return store.Attempt{}, err
	}
	for _, a := range all {
		if a.ID == id {
			return a, nil
		}
	}
	return store.Attempt{}, domain.Errorf(domain.NotFound, "the run has no such attempt")
}

// settled says that no output of an attempt can follow. While the outcome is unknown the worker may still
// come back with the rest.
func settled(r store.Run, a store.Attempt) bool {
	return a.State.Terminal() && (a.ID != r.Last.ID || r.State != statemachine.RunUnknownOutcome)
}

// content asks the worker for a part. It returns nil if nobody has it any more. What the worker gives is
// passed on only if it is what the event says.
func (b *Broker) content(ctx context.Context, tenant string, a store.Attempt, part *store.Part) ([]byte, error) {
	if part.Artifact == nil {
		return nil, nil
	}
	conn := b.connected(a.Backend)
	if conn == nil {
		return nil, away()
	}
	asking, cancel := context.WithTimeout(ctx, callTime)
	defer cancel()
	content, err := conn.adapter.Artifact(asking, tenant, part.Artifact.SHA256)
	switch {
	case err == nil && uint64(len(content)) == part.Length && workspacefs.Digest(content) == part.Artifact.SHA256:
		return content, nil
	case err == nil, domain.Is(err, domain.NotFound), domain.Is(err, domain.Internal), domain.Is(err, domain.FileTooLarge):
		b.Log.Warn("a part of an output is missing", "run_id", part.Run, "attempt_id", a.ID, "stream", part.Stream,
			"byte_offset", part.Offset, "byte_length", part.Length, "cause", err)
		return nil, nil
	case ctx.Err() != nil:
		return nil, ctx.Err()
	case asking.Err() != nil:
		return nil, domain.Errorf(domain.BackendUnavailable, "the worker did not answer in time")
	}
	return nil, err
}

// pause waits for news of a run. The time is for changes that this process did not make.
func (b *Broker) pause(ctx context.Context, news <-chan struct{}) error {
	timer := time.NewTimer(time.Second)
	defer timer.Stop()
	select {
	case <-news:
	case <-timer.C:
	case <-ctx.Done():
		return ctx.Err()
	case <-b.ctx.Done():
		return domain.Errorf(domain.DependencyUnavailable, "the broker is stopping")
	}
	return nil
}
