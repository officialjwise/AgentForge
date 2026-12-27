package statemachine

import (
	"math/rand/v2"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

var (
	row    = regexp.MustCompile(`(?m)^\| ([RAW][0-9]+) \| ([^|]+) \| ([^|]+) \|`)
	quoted = regexp.MustCompile("`([a-z_]+)`")
)

func states(cell string) []string {
	if strings.Contains(cell, "(none)") {
		return []string{None}
	}
	var out []string
	for _, m := range quoted.FindAllStringSubmatch(cell, -1) {
		out = append(out, m[1])
	}
	return out
}

func compare[S ~string](t *testing.T, table Table[S], section string, all []S) {
	t.Helper()
	rows := row.FindAllStringSubmatch(section, -1)
	if len(rows) != len(table.Rules()) {
		t.Fatalf("the document has %d rows, the code %d", len(rows), len(table.Rules()))
	}
	for i, r := range table.Rules() {
		if rows[i][1] != r.Name {
			t.Fatalf("row %d is %s in the document and %s in the code", i, rows[i][1], r.Name)
		}
		from := states(rows[i][2])
		if strings.Contains(rows[i][2], "any except") {
			var rest []string
			for _, s := range all {
				if !slices.Contains(from, string(s)) {
					rest = append(rest, string(s))
				}
			}
			from = rest
		}
		var have []string
		for _, s := range r.From {
			have = append(have, string(s))
		}
		slices.Sort(from)
		slices.Sort(have)
		if !slices.Equal(from, have) || !slices.Equal(states(rows[i][3]), []string{string(r.To)}) {
			t.Errorf("%s: document %v -> %v, code %v -> %v", r.Name, from, states(rows[i][3]), have, r.To)
		}
	}
}

func reachable[S ~string](t Table[S]) []S {
	var out []S
	for _, r := range t.Rules() {
		if !slices.Contains(out, r.To) {
			out = append(out, r.To)
		}
	}
	return out
}

func TestTablesMatchTheDocument(t *testing.T) {
	text, err := os.ReadFile("../../../../docs/architecture/runtime-state-machines.md")
	if err != nil {
		t.Fatal(err)
	}
	parts := regexp.MustCompile(`(?m)^## [0-9]+\. `).Split(string(text), -1)
	compare(t, Run, parts[2], reachable(Run))
	compare(t, Attempt, parts[3], reachable(Attempt))
	compare(t, Workspace, parts[4], reachable(Workspace))
	if len(reachable(Run)) != 12 || len(reachable(Attempt)) != 7 || len(reachable(Workspace)) != 9 {
		t.Error("a state cannot be reached")
	}
}

// Every pair of rule and state that the table does not list is refused and leaves the state alone.
func TestEverythingElseIsIllegal(t *testing.T) {
	for _, r := range Run.Rules() {
		for _, s := range append(reachable(Run), None) {
			to, err := Run.Next(r.Name, s)
			if slices.Contains(r.From, s) != (err == nil) {
				t.Errorf("%s from %q: %v", r.Name, s, err)
			}
			if err != nil && (to != s || !domain.Is(err, domain.InvalidTransition)) {
				t.Errorf("%s from %q gives %q, %v", r.Name, s, to, err)
			}
		}
	}
	if _, err := Run.Next("R99", RunAccepted); err == nil {
		t.Error("an unknown rule was applied")
	}
}

// Random walks through both tables together check the invariants of section 5 that need no data
// (4A-N02). The broker's own test repeats them against the database.
func TestInvariantsOnRandomWalks(t *testing.T) {
	const walks, steps = 20000, 60
	for seed := range uint64(walks) {
		random := rand.New(rand.NewPCG(seed, 4))
		run, attempts, dispatched := RunState(None), []AttemptState{}, []int{}
		for range steps {
			var open []Rule[RunState]
			for _, r := range Run.Rules() {
				if slices.Contains(r.From, run) {
					open = append(open, r)
				}
			}
			if len(open) == 0 {
				t.Fatalf("seed %d: %q is a dead end", seed, run)
			}
			r := open[random.IntN(len(open))]
			if r.Name == "R1" || r.Name == "R17" {
				attempts, dispatched = append(attempts, None), append(dispatched, 0)
			}
			last := len(attempts) - 1
			next, err := AttemptFor(r.Name, attempts[last])
			if err != nil {
				t.Fatalf("seed %d: %s fits the run in %q but not its attempt in %q", seed, r.Name, run, attempts[last])
			}
			if run == RunClosed && r.Name != "R17" {
				t.Fatalf("seed %d: %s leaves closed", seed, r.Name)
			}
			if r.Name == "R2" {
				dispatched[last]++
			}
			run, attempts[last] = r.To, next
			for i, a := range attempts {
				if i < last && !a.Terminal() || dispatched[i] > 1 {
					t.Fatalf("seed %d: attempt %d is %q after %s, dispatched %d times", seed, i, a, r.Name, dispatched[i])
				}
			}
			if ended := run == RunCleaningUp || run == RunClosed; ended && !attempts[last].Terminal() {
				t.Fatalf("seed %d: the run is %q with an attempt in %q", seed, run, attempts[last])
			}
		}
	}
}
