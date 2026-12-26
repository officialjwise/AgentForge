package policy

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/devfile"
	"github.com/officialjwise/AgentForge/services/sandbox-manager/internal/domain"
)

func TestOnlyInDevAndTest(t *testing.T) {
	for _, stage := range []devfile.Stage{"", "staging", "prod", "production", "DEV", "development"} {
		if _, err := NewStaticDevVerifier(stage, t.TempDir()); err == nil {
			t.Errorf("accepted in %q", stage)
		}
	}
}

func TestVerify(t *testing.T) {
	folder := t.TempDir()
	v, err := NewStaticDevVerifier("test", folder)
	if err != nil {
		t.Fatal(err)
	}
	hash, _ := ProjectionHash(StartRun, map[string]any{"a": "b"})
	request := Request{Ref: domain.NewID(domain.Decision), Tenant: domain.NewID(domain.Tenant), Action: StartRun, Resource: domain.NewID(domain.Workspace), Hash: hash}
	good := func() Document {
		var d Document
		d.Decision.ID, d.Decision.Effect, d.Decision.Action = request.Ref, "allow", request.Action
		d.Decision.Resource.Type, d.Decision.Resource.ID, d.Decision.Resource.Tenant = "workspace", request.Resource, request.Tenant
		d.Binding.Hash, d.Binding.Project, d.Binding.Principal = hash, domain.NewID(domain.Project), domain.NewID(domain.User)
		d.Binding.Mode, d.Binding.Grant, d.Binding.Expires = "agent", "grant-1", time.Now().Add(time.Minute)
		return d
	}
	past := time.Now().Add(-time.Second)
	for name, c := range map[string]struct {
		change func(*Document)
		want   domain.Code
	}{
		"valid":              {func(*Document) {}, ""},
		"denied":             {func(d *Document) { d.Decision.Effect = "deny" }, domain.PolicyDenied},
		"needs approval":     {func(d *Document) { d.Decision.Effect = "require_approval" }, domain.PolicyDenied},
		"unknown obligation": {func(d *Document) { d.Decision.Obligations = []string{"two_person"} }, domain.PolicyDenied},
		"another decision":   {func(d *Document) { d.Decision.ID = domain.NewID(domain.Decision) }, domain.DecisionRequired},
		"another tenant":     {func(d *Document) { d.Decision.Resource.Tenant = domain.NewID(domain.Tenant) }, domain.DecisionRequired},
		"another action":     {func(d *Document) { d.Decision.Action = ResumeRun }, domain.DecisionRequired},
		"another resource":   {func(d *Document) { d.Decision.Resource.ID = domain.NewID(domain.Workspace) }, domain.DecisionRequired},
		"other parameters":   {func(d *Document) { d.Binding.Hash = strings.Replace(hash, "sha256:", "sha256:0", 1) }, domain.DecisionRequired},
		"no hash":            {func(d *Document) { d.Binding.Hash = "" }, domain.DecisionRequired},
		"expired":            {func(d *Document) { d.Binding.Expires = past }, domain.DecisionRequired},
		"no expiry":          {func(d *Document) { d.Binding.Expires = time.Time{} }, domain.DecisionRequired},
		"ended grant":        {func(d *Document) { d.Binding.Ends = &past }, domain.DecisionRequired},
		"no project":         {func(d *Document) { d.Binding.Project = "" }, domain.DecisionRequired},
		"no principal":       {func(d *Document) { d.Binding.Principal = domain.NewID(domain.Tenant) }, domain.DecisionRequired},
		"no mode":            {func(d *Document) { d.Binding.Mode = "" }, domain.DecisionRequired},
		"no grant":           {func(d *Document) { d.Binding.Grant = "" }, domain.DecisionRequired},
	} {
		t.Run(name, func(t *testing.T) {
			d := good()
			c.change(&d)
			write(t, folder, request.Ref, d, 0o600)
			g, err := v.Verify(t.Context(), request)
			if domain.CodeOf(err) != c.want && !(err == nil && c.want == "") {
				t.Fatalf("got %v", err)
			}
			if err == nil && (g.Project != d.Binding.Project || g.Principal != d.Binding.Principal || g.Mode != "agent" || g.Tenant != request.Tenant) {
				t.Errorf("got %+v", g)
			}
		})
	}
	// What is granted ends with the decision or with its grant, whichever is first.
	for name, grant := range map[string]time.Duration{"no end of the grant": 0, "grant ends first": 30 * time.Second, "decision expires first": time.Hour} {
		t.Run(name, func(t *testing.T) {
			d := good()
			want := d.Binding.Expires
			if grant != 0 {
				ends := time.Now().Add(grant)
				d.Binding.Ends = &ends
				if ends.Before(want) {
					want = ends
				}
			}
			write(t, folder, request.Ref, d, 0o600)
			if g, err := v.Verify(t.Context(), request); err != nil || g.Until == nil || !g.Until.Equal(want) {
				t.Errorf("until %v instead of %v, %v", g.Until, want, err)
			}
		})
	}
	t.Run("files that are not accepted", func(t *testing.T) {
		path := filepath.Join(folder, request.Ref+".json")
		check := func(what string) {
			t.Helper()
			if _, err := v.Verify(t.Context(), request); domain.CodeOf(err) != domain.DecisionRequired {
				t.Errorf("%s: %v", what, err)
			}
		}
		write(t, folder, request.Ref, good(), 0o666)
		check("writable by others")
		os.Remove(path)
		check("not there")
		write(t, folder, "elsewhere", good(), 0o600)
		if err := os.Symlink(filepath.Join(folder, "elsewhere.json"), path); err != nil {
			t.Fatal(err)
		}
		check("a link")
		os.Remove(path)
		if err := os.WriteFile(path, []byte(`{"decision":{},"binding":{},"extra":1}`), 0o600); err != nil {
			t.Fatal(err)
		}
		check("an unknown field")
		r := request
		r.Ref = "../elsewhere"
		if _, err := v.Verify(t.Context(), r); domain.CodeOf(err) != domain.DecisionRequired {
			t.Errorf("a path instead of an ID: %v", err)
		}
	})
}

func write(t *testing.T, folder, name string, d Document, mode os.FileMode) {
	t.Helper()
	content, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(folder, name+".json")
	if err := os.WriteFile(path, content, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatal(err)
	}
}
