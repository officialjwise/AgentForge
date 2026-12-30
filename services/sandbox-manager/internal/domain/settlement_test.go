package domain

import "testing"

// While a worker is connected, the start of the machine that it reports is compared with the one that was
// stored with the attempt.
func TestStatementFits(t *testing.T) {
	const refused = PreconditionFailed
	for _, c := range []struct {
		statement                              Statement
		same, another, oldMissing, bothMissing Code
	}{
		{ProcessEnded, "", "", "", ""},
		{MachineRestarted, refused, "", refused, refused},
		{MachineGone, refused, "", refused, refused},
		{"", Invalid, Invalid, Invalid, Invalid},
		{"process_finished", Invalid, Invalid, Invalid, Invalid},
	} {
		for _, now := range []struct {
			name, then, now string
			want            Code
		}{
			{"the same start", "a", "a", c.same}, {"another start", "a", "b", c.another},
			{"no start with the attempt", "", "b", c.oldMissing}, {"no start from the worker", "a", "", c.oldMissing},
			{"neither", "", "", c.bothMissing},
		} {
			err := c.statement.Fits(now.then, now.now)
			if (err == nil) != (now.want == "") || err != nil && !Is(err, now.want) {
				t.Errorf("%q with %s: %v instead of %q", c.statement, now.name, err, now.want)
			}
		}
	}
}
