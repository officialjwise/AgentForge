// Package outbox publishes the events that the store wrote. Each is published at least once: a crash
// between the acknowledgement and the mark repeats it, and its ID lets receivers skip the repetition.
package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"slices"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/events"
)

// Stream holds the events of the runtime. The control plane has its own.
const Stream = "AF_RUNTIME_V1"

// Subjects is what the stream captures.
func Subjects(env string) string { return "af." + env + ".runtime.>" }

// Subject is where an event goes (docs/api/conventions.md section 4.3).
func Subject(env string, t events.Type) string { return "af." + env + ".runtime." + string(t) + ".v1" }

// settings are the limits of the development stream of the control plane. A full stream refuses new
// events, which then wait in the outbox.
func settings(env string) jetstream.StreamConfig {
	return jetstream.StreamConfig{
		Name: Stream, Subjects: []string{Subjects(env)}, Storage: jetstream.FileStorage, Discard: jetstream.DiscardNew,
		MaxBytes: 256 << 20, MaxAge: 14 * 24 * time.Hour, Duplicates: 2 * time.Minute,
	}
}

// Setup makes the stream or brings its settings up to date. It leaves the stream of another environment
// alone: a relay that uses it would set its events aside.
func Setup(ctx context.Context, js jetstream.JetStream, env string) error {
	own := settings(env)
	s, err := js.Stream(ctx, Stream)
	if errors.Is(err, jetstream.ErrStreamNotFound) {
		_, err = js.CreateStream(ctx, own) // It fails if somebody made another one in the meantime.
		return err
	}
	if err != nil {
		return err
	}
	if there := s.CachedInfo().Config.Subjects; !slices.Equal(there, own.Subjects) {
		return fmt.Errorf("the stream %s takes %v and not only %s: it was made for another environment. Each one needs a NATS server or account of its own", Stream, there, Subjects(env))
	}
	_, err = js.UpdateStream(ctx, own)
	return err
}

// Check says whether events can be published: the stream is there and takes the subjects of this
// environment. Without it every event would be tried in vain and then set aside.
func Check(ctx context.Context, js jetstream.JetStream, env string) error {
	s, err := js.Stream(ctx, Stream)
	if errors.Is(err, jetstream.ErrStreamNotFound) {
		return fmt.Errorf("the stream %s does not exist: run runtime-broker migrate with RUNTIME_OWNER_NATS_URL", Stream)
	}
	if err != nil {
		return fmt.Errorf("the stream %s cannot be checked: %w", Stream, err)
	}
	if !slices.Contains(s.CachedInfo().Config.Subjects, Subjects(env)) {
		return fmt.Errorf("the stream %s does not take %s: it was made for another environment", Stream, Subjects(env))
	}
	return nil
}

// Relay is the loop that publishes. Several may run: a row is locked while one has it.
type Relay struct {
	DB  *pgxpool.Pool // As af_runtime_relay.
	JS  jetstream.JetStream
	Env string
	Log *slog.Logger
	// Attempts is how often an event is tried before it is set aside. Pause is the longest pause.
	Attempts int
	Pause    time.Duration
	// Count is how often the counters are logged, if they have changed. 0 is once a minute.
	Count time.Duration

	published, retried, aside atomic.Int64
}

// Counts are plain numbers of what this process did: events published, tries that failed and will be
// repeated, and events set aside after the last one.
type Counts struct{ Published, Retried, SetAside int64 }

func (r *Relay) Counts() Counts {
	return Counts{r.published.Load(), r.retried.Load(), r.aside.Load()}
}

const (
	batch   = 100
	timeout = 5 * time.Second
	idle    = 500 * time.Millisecond
)

// Run publishes until ctx ends.
func (r *Relay) Run(ctx context.Context) {
	every := r.Count
	if every <= 0 {
		every = time.Minute
	}
	last, next := r.Counts(), time.Now().Add(every)
	tell := func() {
		if now := r.Counts(); now != last {
			r.Log.Info("relay counters", "published", now.Published, "retried", now.Retried, "set_aside", now.SetAside)
			last = now
		}
	}
	defer tell()
	for ctx.Err() == nil {
		if time.Now().After(next) {
			tell()
			next = time.Now().Add(every)
		}
		n, err := r.Step(ctx)
		if err != nil && ctx.Err() == nil {
			r.Log.Warn("the outbox was not read", "cause", err)
		}
		if n == batch && err == nil {
			continue
		}
		select {
		case <-time.After(idle):
		case <-ctx.Done():
		}
	}
}

type row struct {
	ID       [16]byte
	Tenant   [16]byte
	Event    []byte
	Attempts int
}

// Step handles one batch and returns how many rows it had.
func (r *Relay) Step(ctx context.Context) (n int, err error) {
	var done Counts
	err = pgx.BeginFunc(ctx, r.DB, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT id,tenant_id,event,attempts FROM runtime.outbox_events
 WHERE published_at IS NULL AND dead_lettered_at IS NULL AND available_at<=now()
 ORDER BY available_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`, batch)
		if err != nil {
			return err
		}
		all, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
		if err != nil {
			return err
		}
		n = len(all)
		acks := make([]jetstream.PubAckFuture, n)
		codes := make([]string, n)
		for i, e := range all {
			message, err := r.message(e)
			if err != nil {
				codes[i] = "EVENT_INVALID"
				continue
			}
			if acks[i], err = r.JS.PublishMsgAsync(message, jetstream.WithExpectStream(Stream)); err != nil {
				codes[i] = "PUBLISH_FAILED"
			}
		}
		late := time.After(timeout)
		var published [][16]byte
		for i, e := range all {
			if codes[i] == "" {
				select {
				case <-acks[i].Ok():
					published = append(published, e.ID)
					continue
				case <-acks[i].Err():
				case <-late:
					late = closed
				case <-ctx.Done():
					return ctx.Err()
				}
				codes[i] = "PUBLISH_FAILED"
			}
			dead, err := r.failed(ctx, tx, e, codes[i])
			if err != nil {
				return err
			}
			if dead {
				done.SetAside++
			} else {
				done.Retried++
			}
		}
		done.Published = int64(len(published))
		_, err = tx.Exec(ctx, "UPDATE runtime.outbox_events SET published_at=clock_timestamp(),last_error_code=NULL WHERE id=ANY($1)", published)
		return err
	})
	if err == nil { // What was rolled back is done again, and counted then.
		r.published.Add(done.Published)
		r.retried.Add(done.Retried)
		r.aside.Add(done.SetAside)
	}
	return n, err
}

// closed is always ready, so that after the time is over nobody waits any more.
var closed = func() <-chan time.Time {
	c := make(chan time.Time)
	close(c)
	return c
}()

func (r *Relay) message(e row) (*nats.Msg, error) {
	var v events.Envelope
	if err := json.Unmarshal(e.Event, &v); err != nil {
		return nil, err
	}
	if v.ID != domain.FormatID(domain.Event, e.ID) || v.Tenant != domain.FormatID(domain.Tenant, e.Tenant) || v.Type == "" {
		return nil, errors.New("the event is not the one of this row")
	}
	v.PublishedAt = events.Stamp(time.Now())
	data, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	m := nats.NewMsg(Subject(r.Env, v.Type))
	m.Data = data
	m.Header.Set(jetstream.MsgIDHeader, v.ID)
	return m, nil
}

// failed stores a failed try and says whether it was the last one.
func (r *Relay) failed(ctx context.Context, tx pgx.Tx, e row, code string) (dead bool, err error) {
	attempts := e.Attempts + 1
	pause := min(time.Second<<min(attempts, 20), r.Pause)
	pause = pause*3/4 + rand.N(pause/4+1)
	dead = attempts >= r.Attempts
	_, err = tx.Exec(ctx, `UPDATE runtime.outbox_events SET attempts=$2,last_error_code=$3,
 available_at=clock_timestamp()+$4*interval '1 second',dead_lettered_at=CASE WHEN $5 THEN clock_timestamp() END WHERE id=$1`,
		e.ID, attempts, code, pause.Seconds(), dead)
	level := slog.LevelWarn
	if dead {
		level = slog.LevelError
	}
	r.Log.Log(ctx, level, "an event was not published", "event_id", domain.FormatID(domain.Event, e.ID), "code", code, "attempts", attempts, "set_aside", dead)
	return dead, err
}
