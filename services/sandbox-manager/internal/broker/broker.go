// Package broker decides what runs where and keeps the truth about it. State is stored before a
// backend is asked to act, and what a backend reports is stored before anybody is told
// (docs/architecture/runtime-state-machines.md).
package broker

import (
	"context"
	"errors"
	"hash/fnv"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/auth"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/backend"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/policy"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/store"
)

// Config is what a broker works with. A time of 0 is the normal one.
type Config struct {
	Store  *store.Store
	Policy policy.DecisionVerifier
	Log    *slog.Logger
	// Stage is where the broker runs. The output of programs is shown in dev and test only, since no redaction finds every secret.
	Stage devfile.Stage
	// ChooseFake lets the broker choose a fake backend by itself, which is for tests. Otherwise somebody
	// has to name it, as they have to for the local one.
	ChooseFake bool
	// PerTenant limits the active runs of one tenant.
	PerTenant int
	// Patience is how long an accepted run waits for a backend that is not there, from the moment it
	// finds it missing. What it waited for before does not count.
	Patience time.Duration
	// Reconcile is how long a lost run waits for its worker before its outcome counts as unknown. A worker
	// that comes back later cannot change the outcome any more.
	Reconcile time.Duration
	// Health is how often the health of backends is stored, and Sweep how often workspaces are
	// looked through.
	Health, Sweep time.Duration
	// Count is how often the counters are logged, if they have changed.
	Count time.Duration
	// Reader is how long somebody who reads output may take for one part. Then the connection ends.
	Reader time.Duration
}

const (
	// callTime bounds one call to a backend.
	callTime = 30 * time.Second
	// workspaceTime bounds making and destroying a workspace.
	workspaceTime = time.Minute
	idleTTL       = 30 * time.Minute
	longestTTL    = 30 * 24 * time.Hour
)

// Broker runs the engine.
type Broker struct {
	Config
	ctx  context.Context
	stop context.CancelFunc
	work sync.WaitGroup

	mu      sync.Mutex
	closed  bool
	live    map[string]*connection   // By backend.
	drivers map[string]chan struct{} // By run: a place for one request to look again.
	// changed is closed when a backend came or a place became free.
	changed chan struct{}
	// news is closed when a run has a new event. It exists while somebody waits.
	news map[string]chan struct{}
	// reviews has the connections that are being asked about settled runs, and whether to look once more.
	reviews map[*connection]bool
	// gates are shared by workspaces whose IDs have the same hash, so that their number is bounded.
	gates [1024]sync.RWMutex
}

// connection is a backend that is there now.
type connection struct {
	backend, tenant, journal, boot string
	adapter                        backend.Adapter
	gone                           <-chan struct{}
	// since is when it came.
	since time.Time

	mu sync.Mutex
	// free has what the worker said last about settled attempts: true if it has no process of one, or
	// cannot know. An attempt that is not in here was not asked about on this connection.
	free map[string]bool
}

// answered notes what the worker said about a settled attempt. True means that somebody may go on now.
func (c *connection) answered(attempt string, free bool) (news bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	news = free && !c.free[attempt]
	if c.free == nil {
		c.free = map[string]bool{}
	}
	c.free[attempt] = free
	return news
}

func (c *connection) allFree(attempts []string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return !slices.ContainsFunc(attempts, func(a string) bool { return !c.free[a] })
}

func (c *connection) ended() bool {
	select {
	case <-c.gone:
		return true
	default:
		return false
	}
}

// Start takes up the work that an earlier broker left. Whatever that one had given to a worker is
// lost until the worker has been asked about it.
func Start(ctx context.Context, c Config) (*Broker, error) {
	def := func(d *time.Duration, normal time.Duration) {
		if *d <= 0 {
			*d = normal
		}
	}
	def(&c.Patience, 30*time.Second)
	def(&c.Reconcile, 15*time.Minute)
	def(&c.Health, 10*time.Second)
	def(&c.Sweep, 15*time.Second)
	def(&c.Count, time.Minute)
	def(&c.Reader, 30*time.Second)
	if c.PerTenant <= 0 {
		c.PerTenant = 20
	}
	if c.Log == nil {
		c.Log = slog.New(slog.DiscardHandler)
	}
	b := &Broker{
		Config: c, live: map[string]*connection{}, drivers: map[string]chan struct{}{}, changed: make(chan struct{}),
		news: map[string]chan struct{}{}, reviews: map[*connection]bool{},
	}
	b.ctx, b.stop = context.WithCancel(context.WithoutCancel(ctx))
	tenants, err := c.Store.Tenants(ctx)
	if err != nil {
		return nil, err
	}
	for _, tenant := range tenants {
		var runs []string
		err := c.Store.In(ctx, tenant, func(tx *store.Tx) (err error) {
			if err = tx.Disconnected(ctx); err == nil {
				runs, err = tx.Unfinished(ctx)
			}
			return err
		})
		if err != nil {
			b.Close()
			return nil, err
		}
		for _, run := range runs {
			b.drive(tenant, run)
		}
	}
	b.work.Go(b.sweepForever)
	b.work.Go(b.countForever)
	return b, nil
}

// countForever logs the counters while they change, and once more when the broker stops.
func (b *Broker) countForever() {
	last := b.Store.Counts()
	for more := true; more; {
		more = b.wait(b.Count)
		now := b.Store.Counts()
		if now == last {
			continue
		}
		last = now
		var numbers []any
		for c, n := range now {
			numbers = append(numbers, store.Counter(c).String(), n)
		}
		b.Log.Info("counters", numbers...)
	}
}

// Close stops the engine and leaves every run in the state that is stored.
func (b *Broker) Close() {
	b.mu.Lock()
	b.closed = true
	b.mu.Unlock()
	b.stop()
	b.work.Wait()
}

// Attach registers the backend of a worker and gives it work until gone is closed or ctx ends. The
// name, the tenant and the kind are those of the worker's credential.
func (b *Broker) Attach(ctx context.Context, w auth.Worker, adapter backend.Adapter, gone <-chan struct{}) (string, error) {
	r, err := adapter.Register(ctx)
	if err != nil {
		return "", err
	}
	if err := r.Capabilities.Validate(); err != nil {
		return "", err
	}
	// Until 4D enrolls workers, nothing but its own word supports what a worker reports. A local one
	// that claims isolation is wrong in any case. A fake one may, since tests need it (see ChooseFake).
	if w.Kind == domain.Local && r.Capabilities.Isolation.Value != domain.TrustedLocalNone {
		return "", domain.Errorf(domain.Invalid, "a local backend has no isolation")
	}
	var stored store.Backend
	err = b.Store.In(ctx, w.Tenant, func(tx *store.Tx) error {
		// The transaction holds the row until the place in the list is taken.
		stored, err = tx.Register(ctx, w.Name, w.Kind, "worker:"+w.Name, r)
		if err != nil {
			return err
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.live[stored.ID] != nil {
			return domain.Errorf(domain.Conflict, "a worker for this backend is connected already")
		}
		b.live[stored.ID] = &connection{
			backend: stored.ID, tenant: w.Tenant, journal: r.JournalID, boot: r.BootID, adapter: adapter, gone: gone, since: time.Now(),
		}
		return nil
	})
	if err != nil {
		b.mu.Lock()
		if c := b.live[stored.ID]; c != nil && c.adapter == adapter {
			delete(b.live, stored.ID)
		}
		b.mu.Unlock()
		return "", err
	}
	b.mu.Lock()
	c := b.live[stored.ID]
	if b.closed {
		delete(b.live, stored.ID)
		b.mu.Unlock()
		return "", away()
	}
	b.work.Go(func() { b.watch(c) })
	b.mu.Unlock()
	b.Log.Info("backend connected", "backend_id", stored.ID, "tenant_id", w.Tenant, "kind", w.Kind)
	b.review(c)
	b.wakeAll()
	return stored.ID, nil
}

// watch stores the health of a backend until it is gone.
func (b *Broker) watch(c *connection) {
	tick := time.NewTicker(b.Health)
	defer tick.Stop()
	var last domain.HealthState
	for here := true; here; {
		select {
		case <-tick.C:
			ctx, cancel := context.WithTimeout(b.ctx, callTime)
			h, err := c.adapter.Health(ctx)
			if err == nil && !c.ended() {
				err = b.Store.In(ctx, c.tenant, func(tx *store.Tx) error { return tx.SetHealth(ctx, c.backend, h, true) })
			}
			cancel()
			if err != nil {
				b.Log.Warn("the health of a backend was not stored", "backend_id", c.backend, "code", domain.CodeOf(err))
			} else if h.State != last {
				last = h.State
				b.wakeAll()
			}
		case <-c.gone:
			here = false
		case <-b.ctx.Done():
			here = false
		}
	}
	h := domain.Health{State: domain.Unavailable, ReasonCodes: []string{"worker.disconnected"}, LastHeartbeat: time.Now().UTC()}
	// The broker may be stopping, so this has a time of its own.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(b.ctx), 5*time.Second)
	defer cancel()
	if err := b.Store.In(ctx, c.tenant, func(tx *store.Tx) error { return tx.SetHealth(ctx, c.backend, h, false) }); err != nil {
		b.Log.Warn("the end of a connection was not stored", "backend_id", c.backend, "code", domain.CodeOf(err))
	}
	b.mu.Lock()
	delete(b.live, c.backend)
	b.mu.Unlock()
	b.Log.Info("backend disconnected", "backend_id", c.backend, "tenant_id", c.tenant)
}

// connected returns the connection of a backend, or nil.
func (b *Broker) connected(id string) *connection {
	b.mu.Lock()
	defer b.mu.Unlock()
	if c := b.live[id]; c != nil && !c.ended() {
		return c
	}
	return nil
}

func away() error { return domain.Errorf(domain.BackendUnavailable, "the backend is not connected") }

// usable returns the connection of a backend that takes new work.
func (b *Broker) usable(ctx context.Context, id string) (*connection, error) {
	c := b.connected(id)
	if c == nil {
		return nil, away()
	}
	if h, err := c.adapter.Health(ctx); err != nil || h.State == domain.Unavailable {
		return nil, away()
	}
	return c, nil
}

// wakeAll tells everybody who waits for a backend or a place.
func (b *Broker) wakeAll() {
	b.mu.Lock()
	defer b.mu.Unlock()
	close(b.changed)
	b.changed = make(chan struct{})
}

func (b *Broker) changes() <-chan struct{} {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.changed
}

// tell wakes the readers of a run's events.
func (b *Broker) tell(run string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if c := b.news[run]; c != nil {
		close(c)
		delete(b.news, run)
	}
}

func (b *Broker) newsOf(run string) <-chan struct{} {
	b.mu.Lock()
	defer b.mu.Unlock()
	c := b.news[run]
	if c == nil {
		c = make(chan struct{})
		b.news[run] = c
	}
	return c
}

// gate orders the use of a workspace's files with what ends it: making, destroying and holding a
// workspace wait for file operations that are under way, and keep new ones out.
func (b *Broker) gate(workspace string) *sync.RWMutex {
	h := fnv.New32a()
	h.Write([]byte(workspace))
	return &b.gates[h.Sum32()%uint32(len(b.gates))]
}

// wait returns false when the broker stops.
func (b *Broker) wait(d time.Duration, wake ...<-chan struct{}) bool {
	timer := time.NewTimer(max(d, 0))
	defer timer.Stop()
	var first, second <-chan struct{}
	if len(wake) > 0 {
		first = wake[0]
	}
	if len(wake) > 1 {
		second = wake[1]
	}
	select {
	case <-timer.C:
	case <-first:
	case <-second:
	case <-b.ctx.Done():
		return false
	}
	return true
}

// unclear says whether an error leaves open what a backend did.
func unclear(err error) bool {
	var refusal *domain.Error
	if !errors.As(err, &refusal) {
		return true
	}
	switch refusal.Code {
	case domain.BackendUnavailable, domain.DependencyUnavailable, domain.Internal:
		return true
	}
	return false
}
