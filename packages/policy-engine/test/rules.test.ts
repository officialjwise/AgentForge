// The default rules, compared with what the approved documents say. That stands here a second time and in
// another form, so that a mistake in one of the two shows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type {
  ApproverRole,
  Decision,
  Effect,
  EnvironmentClass,
  Mode,
  Obligations,
  ResourceType,
  Risk,
  Subject,
  When,
} from "@agentforge/contracts/policy/v1";
import {
  actions,
  engineCodes,
  loadBundle,
  modes,
  type Facts,
  type PathUse,
  type Resource,
} from "../src/index.ts";
import { glob, means, name } from "../src/paths.ts";
import {
  bundle,
  codes,
  create,
  decide,
  environment,
  id,
  invoke,
  noWeaker,
  repository,
  steps,
  thing,
  tnt,
  tool,
} from "./samples.ts";
const main = { name: "main", protected: true };
const places = {
  "a workspace": thing("workspace"),
  "a database": thing("database"),
  "an outside service": thing("external"),
  "a case": thing("case"),
  "a repository": repository("none"),
  "a task branch": repository(),
  "a protected branch": repository(main),
  "an unknown branch": repository("unknown"),
} satisfies Record<string, Resource>;
// What the arguments say about files.
const files = {
  none: ["none", []],
  "a source file": ["named", ["src/a.ts"]],
  "a protected file": ["named", ["src/a.ts", ".github/workflows/ci.yml"]],
  "a secret file": ["named", ["src/a.ts", ".env"]],
  "a file of Git": ["named", ["src/a.ts", ".git/config"]],
  "a whole folder": ["below", ["src"]],
  unknown: ["unknown", []],
} satisfies Record<string, readonly [PathUse, readonly string[]]>;
interface Case {
  readonly risk: Risk;
  readonly files: keyof typeof files;
  readonly place: keyof typeof places;
  readonly mode: Mode;
  readonly environment: EnvironmentClass | "none" | "unknown";
  readonly subject: Subject;
  readonly kind: "managed" | "personal";
}
const facts = ({ risk, files: about, place, mode, environment: env, subject, kind }: Case) => {
  const [use, list] = files[about];
  return invoke({
    mode,
    tool: tool(risk, use),
    arguments: list.length ? { files: list } : {},
    resources: [places[place]],
    environment: env === "none" || env === "unknown" ? env : environment(env),
    subject: { type: subject, principal_id: id(subject === "service" ? "svc" : "usr") },
    tenant: { id: tnt, state: "active", kind },
  });
};
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[];

// Prompt 06, section 8. Working without a person who looks on needs the grants of Phase 10, and the
// scanners of the security mode come with Phase 8.
const reads = ["read_only"] as const;
const permitted: Readonly<Record<Mode, readonly Risk[]>> = {
  ask: reads,
  plan: reads,
  edit: [...reads, "workspace_write"],
  agent: [
    ...reads,
    "workspace_write",
    "process_exec",
    "external_side_effect",
    "destructive",
    "credential_use",
  ],
  autonomous: [],
  security: reads,
  forensics: ["evidence_read"],
};
// Prompts 05b, 05c and 06e: what the tools of each class are for. A database is only read, and evidence too.
const outside: readonly ResourceType[] = ["workspace", "repository", "external"];
const meant: Readonly<Record<Risk, readonly ResourceType[]>> = {
  read_only: ["workspace", "repository", "database"],
  workspace_write: ["workspace", "repository"],
  process_exec: ["workspace", "repository"],
  external_side_effect: outside,
  destructive: outside,
  credential_use: outside,
  evidence_read: ["case"],
};
const team: readonly ApproverRole[] = [
  "project_maintainer",
  "project_admin",
  "org_admin",
  "org_owner",
];
const admins = team.slice(1);
type Said = Pick<Decision, "effect" | "obligations" | "high_risk">;
const said = ({ effect, obligations, high_risk }: Decision): Said => ({
  effect,
  obligations,
  high_risk,
});
const no = { effect: "deny", obligations: {}, high_risk: true } as const;
function documents(c: Case): Said {
  const { risk, mode, environment: env } = c,
    { type } = places[c.place];
  // Programs that act for nobody come with Phase 10, and what nobody knows is not allowed (5A-F02).
  if (c.subject === "service" || env === "unknown") return no;
  if (!permitted[mode].includes(risk) || !meant[risk].includes(type)) return no;
  // 5C-F14. A database always belongs to an environment, and a case to none.
  if (type === "database" && (env === "none" || env === "production")) return no;
  if (type === "case" && env !== "none") return no;
  // 5B-F06.
  const branch = c.place === "a protected branch" || c.place === "an unknown branch";
  if (branch && risk !== "read_only") return no;
  // 5C-F06. A program is held by the sandbox of 4C instead, and evidence is no file of a workspace.
  const closed = ["a secret file", "a file of Git", "a whole folder", "unknown"].includes(c.files);
  if (closed && risk !== "process_exec" && risk !== "evidence_read") return no;

  // ADR-0049, item 9: who has to agree, and for how long that is good. It always takes somebody else than
  // whoever asks (5A-F07), so in a personal workspace nobody can.
  const asked: { by: readonly ApproverRole[]; minutes: number }[] = [];
  if (
    risk === "external_side_effect" ||
    (risk === "workspace_write" && c.files === "a protected file")
  )
    asked.push({ by: team, minutes: 60 });
  if (env === "staging") asked.push({ by: team, minutes: 60 });
  if (env === "production" || risk === "destructive") asked.push({ by: admins, minutes: 15 });
  if (risk === "credential_use") asked.push({ by: ["security_admin", "org_owner"], minutes: 15 });
  if (asked.length && c.kind === "personal") return no;

  const people =
    env === "staging" || env === "production" || type === "database" || type === "case";
  const minutes = Math.min(...asked.map((a) => a.minutes));
  const obligations: Obligations = {
    ...(people || risk === "credential_use" ? { redact_output: true } : {}),
    ...(minutes === 15 ? { require_mfa_fresh: true } : {}),
    max_output_bytes: 1024 * 1024,
    egress_policy:
      risk === "external_side_effect" || risk === "destructive" || risk === "credential_use"
        ? "declared"
        : "none",
    ...(asked.length
      ? {
          approver_role: asked.map((a) => a.by).reduce((a, b) => a.filter((r) => b.includes(r))),
          approver_count: 1,
          separation_of_duties: true,
          approval_valid_seconds: minutes * 60,
        }
      : {}),
  };
  // FR-POL-005: without its records nothing of this happens. Whoever reads evidence leaves a record as well.
  const high_risk = asked.length > 0 || risk === "evidence_read";
  return { effect: asked.length ? "require_approval" : "allow", obligations, high_risk };
}

const environments = ["none", "development", "test", "staging", "production", "unknown"] as const;
const kinds = ["managed", "personal"] as const;
const what = keys(meant).flatMap((risk) => {
  // Nobody knows which files a program touches, and the tools for evidence name none.
  const about: readonly Case["files"][] =
    risk === "process_exec" ? ["unknown"] : risk === "evidence_read" ? ["none"] : keys(files);
  return about.flatMap((f) => keys(places).map((place) => ({ risk, files: f, place })));
});
function each(judge: (c: Omit<Case, "subject">) => void) {
  for (const w of what)
    for (const mode of keys(permitted))
      for (const environment of environments)
        for (const kind of kinds) judge({ ...w, mode, environment, kind });
}
test("the default rules say what the documents say", () => {
  const seen: Record<Effect, number> = { allow: 0, require_approval: 0, deny: 0 };
  each((c) => {
    for (const subject of ["user", "agent", "service"] as const) {
      const one = { ...c, subject };
      const decision = decide(facts(one));
      assert.deepEqual(said(decision), documents(one), JSON.stringify(one));
      seen[decision.effect]++;
    }
  });
  // The numbers say that all of this was really compared.
  assert.equal(seen.allow + seen.require_approval + seen.deny, what.length * 7 * 6 * 2 * 3);
  assert.ok(seen.allow > 300 && seen.require_approval > 300, JSON.stringify(seen));
});
test("where more is at stake, or a mode promises less, no more is allowed", () => {
  const strict = (c: Omit<Case, "subject">, other: Partial<Case>, note: string) => {
    const a = decide(facts({ ...c, subject: "agent" })),
      b = decide(facts({ ...c, subject: "agent", ...other }));
    assert.ok(noWeaker(a, b), note + " " + JSON.stringify([c, other, a, b]));
  };
  each((c) => {
    if (c.environment === "production") strict(c, { environment: "staging" }, "production");
    if (c.environment === "staging") strict(c, { environment: "test" }, "staging");
    if (c.environment === "test") strict(c, { environment: "development" }, "test");
    if (c.environment === "development") strict(c, { environment: "test" }, "development");
    if (c.mode === "ask") strict(c, { mode: "plan" }, "ask");
    if (c.mode === "plan") strict(c, { mode: "edit" }, "plan");
    if (c.mode === "edit" || c.mode === "security") strict(c, { mode: "agent" }, c.mode);
    if (c.kind === "personal") strict(c, { kind: "managed" }, "personal");
  });
});
test("a used-up budget ends everything, and so does one that nobody knows", () => {
  each((c) => {
    const one = facts({ ...c, subject: "user" }),
      before = decide(one);
    if (before.effect === "deny") return;
    assert.deepEqual(decide({ ...one, budget: "not_tracked" }), before);
    assert.deepEqual(codes(decide({ ...one, budget: "exhausted" })), ["budget_exhausted"]);
    assert.deepEqual(codes(decide({ ...one, budget: "unknown" })), ["budget_exhausted?"]);
  });
});
// The same as a run. It always has its workspace, and here something else as well.
const running = (one: Facts) => {
  const { tool: _, arguments: __, action: ___, run: ____, ...rest } = one;
  const workspace = thing("workspace"),
    others = one.resources.filter((r) => r.type !== "workspace");
  return { ...rest, resources: [workspace, ...others] };
};
test("starting or resuming a run is judged like running a program", () => {
  each((c) => {
    if (c.risk !== "process_exec") return;
    const one = facts({ ...c, subject: "agent" }),
      run = running(one);
    for (const budget of ["within", "exhausted"] as const) {
      const as = decide({ ...one, resources: run.resources, budget });
      for (const step of ["run.create", "run.resume"] as const)
        assert.deepEqual(decide(steps[step]({ ...run, budget })), as, step + JSON.stringify(c));
    }
  });
});
test("the other steps of the runtime", () => {
  let allowed = 0;
  for (const step of ["run.settle", "folder.open", "workspace.create"] as const)
    for (const subject of ["user", "agent", "service", "unknown"] as const)
      for (const mode of keys(permitted))
        for (const env of environments)
          for (const kind of kinds) {
            const one = steps[step]({
              mode,
              subject: { type: subject, principal_id: id(subject === "service" ? "svc" : "usr") },
              environment: env === "none" || env === "unknown" ? env : environment(env),
              tenant: { id: tnt, state: "active", kind },
            });
            // Whoever settles a run or opens a folder on a computer is a person. A new workspace is as
            // harmless as a new file in it. None of the three has rules for staging or production yet.
            const person = step !== "workspace.create";
            const may =
              ["none", "development", "test"].includes(env) &&
              (person
                ? subject === "user" && mode === "edit"
                : ["user", "agent"].includes(subject) && ["edit", "agent"].includes(mode));
            const obligations: Obligations = {
              ...(person ? { require_mfa_fresh: true } : {}),
              egress_policy: "none",
            };
            assert.deepEqual(
              said(decide(one)),
              may ? { effect: "allow", obligations, high_risk: false } : no,
              JSON.stringify([step, subject, mode, env, kind]),
            );
            if (may) allowed++;
          }
  assert.equal(allowed, (1 + 1 + 4) * 3 * 2);
});
test("no default rule opens a shell or a terminal", () => {
  for (const starts of ["shell", "terminal", "unknown"] as const)
    for (const env of ["none", "test", "staging", "production"] as const) {
      const place = { environment: env === "none" ? env : environment(env) };
      const asTool = invoke({
        ...place,
        tool: tool("process_exec", "unknown", starts),
        arguments: {},
      });
      assert.equal(decide(asTool).effect, "deny", starts + " " + env);
      // Nobody can ask for a run without saying how it starts.
      if (starts === "unknown") continue;
      for (const step of ["run.create", "run.resume"] as const)
        assert.equal(decide(steps[step]({ ...place, starts })).effect, "deny", step + " " + starts);
    }
  assert.equal(decide(create({ starts: "program" })).effect, "allow");
});
test("when nobody knows who asked, nothing is opened", () => {
  const subject = { type: "unknown", principal_id: id("usr") } as const;
  each((c) => {
    assert.equal(decide({ ...facts({ ...c, subject: "user" }), subject }).effect, "deny");
  });
  for (const step of Object.values(steps)) assert.equal(decide(step({ subject })).effect, "deny");
});

const call = (risk: Risk, change: Partial<Facts> = {}) =>
  ({ tool: tool(risk), arguments: {}, ...change }) satisfies Partial<Facts>;
const about = (risk: Risk, ...list: string[]) =>
  ({ tool: tool(risk, "named"), arguments: { files: list } }) satisfies Partial<Facts>;
const on = (...resources: Resource[]) => ({ resources }) satisfies Partial<Facts>;
const inside = (kind: EnvironmentClass) => ({ environment: environment(kind) });
const outsideService = on(thing("external"));
const database = on(thing("database"));
const evidence = on(thing("case"));
// A change of the call that reads a file, or one of the steps of the runtime.
const given = (c: Partial<Facts>): Facts => (c.action ? (c as Facts) : invoke(c));
const agent = { type: "agent", principal_id: id("usr") } as const;
const examples: Record<string, [Partial<Facts>, Effect, string[]]> = {
  "reads a file": [{}, "allow", ["read_workspace"]],
  "reads a file in ask mode": [{ mode: "ask" }, "allow", ["read_workspace"]],
  "writes a file": [about("workspace_write", "src/a.ts"), "allow", ["write_workspace"]],
  "writes a file in ask mode": [
    { ...about("workspace_write", "src/a.ts"), mode: "ask" },
    "deny",
    ["mode_does_not_permit"],
  ],
  "changes the build pipeline": [
    about("workspace_write", ".github/workflows/ci.yml"),
    "require_approval",
    ["protected_files", "write_workspace"],
  ],
  "commits on its branch": [
    call("workspace_write", on(repository())),
    "allow",
    ["write_workspace"],
  ],
  "commits on main": [
    call("workspace_write", on(repository(main))),
    "deny",
    ["protected_branches"],
  ],
  "runs the tests": [call("process_exec"), "allow", ["run_declared_target"]],
  "installs packages": [call("external_side_effect"), "require_approval", ["install_dependencies"]],
  "pushes its branch": [
    call("external_side_effect", on(repository())),
    "require_approval",
    ["change_outside"],
  ],
  "pushes to main": [
    call("external_side_effect", on(repository(main))),
    "deny",
    ["protected_branches"],
  ],
  "deploys to staging": [
    call("external_side_effect", { ...outsideService, ...inside("staging") }),
    "require_approval",
    ["change_environment", "staging"],
  ],
  "deploys to production": [
    call("external_side_effect", { ...outsideService, ...inside("production") }),
    "require_approval",
    ["change_environment", "production"],
  ],
  "deletes a folder": [about("destructive", "src/old"), "require_approval", ["destructive"]],
  "deletes a folder where nobody else is": [
    { ...about("destructive", "src/old"), tenant: { id: tnt, state: "active", kind: "personal" } },
    "deny",
    ["personal_workspace", "destructive"],
  ],
  "types a password into a page": [
    call("credential_use", outsideService),
    "require_approval",
    ["credential_use"],
  ],
  "reads the test database": [
    call("read_only", { ...database, ...inside("test") }),
    "allow",
    ["read_database"],
  ],
  "reads the staging database": [
    call("read_only", { ...database, ...inside("staging") }),
    "require_approval",
    ["staging"],
  ],
  "reads the production database": [
    call("read_only", { ...database, ...inside("production") }),
    "deny",
    ["no_matching_rule", "production_database"],
  ],
  "empties a table for a test": [
    call("destructive", { ...database, ...inside("test") }),
    "deny",
    ["no_matching_rule", "database_never_changed"],
  ],
  "reads evidence": [
    call("evidence_read", { ...evidence, mode: "forensics" }),
    "allow",
    ["read_evidence"],
  ],
  "deletes evidence": [
    call("destructive", evidence),
    "deny",
    ["no_matching_rule", "evidence_never_changed"],
  ],
  // Closed until the tools for evidence come with 5C.
  "asks for a copy of evidence": [
    call("external_side_effect", { ...evidence, mode: "forensics" }),
    "deny",
    ["no_matching_rule"],
  ],
  "opens a web page": [
    call("read_only", outsideService),
    "deny",
    ["no_matching_rule", "fetch_from_outside"],
  ],
  "reads a file with secrets": [about("read_only", "src/a.ts", ".env"), "deny", ["secret_files"]],
  "reads Git's own files": [about("read_only", ".git/config"), "deny", ["git_internals"]],
  "searches everywhere without leaving anything out": [
    { tool: tool("read_only", "below"), arguments: { files: ["src"] } },
    "deny",
    ["git_internals?", "secret_files?"],
  ],
  "starts a run": [steps["run.create"](), "allow", ["run_declared_target"]],
  "resumes a run": [steps["run.resume"](), "allow", ["run_declared_target"]],
  "starts a run with a shell": [create({ starts: "shell" }), "deny", ["no_matching_rule"]],
  "creates a workspace": [steps["workspace.create"](), "allow", ["create_workspace"]],
  "opens a folder on their computer": [steps["folder.open"](), "allow", ["open_folder"]],
  "lets an agent open a folder": [
    steps["folder.open"]({ subject: agent }),
    "deny",
    ["person_needed"],
  ],
  "says what became of a run": [steps["run.settle"](), "allow", ["settle_run"]],
  "lets an agent say what became of its run": [
    steps["run.settle"]({ subject: agent, mode: "agent" }),
    "deny",
    ["person_needed"],
  ],
  "goes on after the budget is used up": [{ budget: "exhausted" }, "deny", ["budget_exhausted"]],
  "works while nobody looks on": [{ mode: "autonomous" }, "deny", ["mode_does_not_permit"]],
  "is a program that acts for nobody": [
    { subject: { type: "service", principal_id: id("svc") } },
    "deny",
    ["no_matching_rule"],
  ],
};
test("says for each example what happens and why", () => {
  for (const [title, [change, effect, why]] of Object.entries(examples)) {
    const decision = decide(given(change));
    assert.deepEqual([decision.effect, codes(decision)], [effect, why], "Somebody " + title);
  }
  const used = new Set(Object.values(examples).flatMap(([, , why]) => why));
  for (const rule of bundle.rules) assert.ok(used.has(rule.id), "no example for " + rule.id);
});
test("several resources count together", () => {
  const both = (...resources: Resource[]) =>
    decide(invoke(call("read_only", { ...on(...resources), ...inside("test") })));
  const read = both(thing("workspace"), thing("database"));
  assert.deepEqual(codes(read), ["read_database", "read_workspace"]);
  assert.equal(read.obligations.redact_output, true);
  assert.deepEqual(codes(both(thing("workspace"), thing("external"))), [
    "no_matching_rule",
    "fetch_from_outside",
  ]);
  const push = call("external_side_effect", on(repository(), repository(main)));
  assert.deepEqual(codes(decide(invoke(push))), ["protected_branches"]);
});
// Later rules that open far too much.
const mistake = (id: string, when: When) => ({
  id,
  reason: "A mistake.",
  effect: "require_approval",
  when: {
    actions: keys(actions),
    subjects: ["user", "agent", "service"],
    modes: keys(permitted),
    risks: keys(meant),
    resources: ["workspace", "repository", "database", "case", "external", "project", "backend"],
    environments: ["none", "development", "test", "staging", "production"],
    ...when,
  },
  obligations: {
    approver_role: team,
    approver_count: 1,
    separation_of_duties: true,
    approval_valid_seconds: 3600,
  },
});
const careless = loadBundle({
  ...bundle,
  rules: [
    ...bundle.rules,
    mistake("everything", {}),
    mistake("every_way", {
      actions: ["tool.invoke", "run.create", "run.resume"],
      risks: ["process_exec"],
      starts: ["program", "shell", "terminal"],
    }),
  ],
});
test("what is closed for good stays closed, even if a later rule opens far too much", () => {
  for (const [title, [change, effect, why]] of Object.entries(examples)) {
    const decision = decide(given(change), undefined, careless);
    // What nobody closed is open now. That shows that the new rule does what it says.
    const held = effect === "deny" ? why.filter((code) => code !== "no_matching_rule") : [];
    assert.equal(decision.effect, held.length ? "deny" : "require_approval", title);
    for (const code of held) assert.ok(codes(decision).includes(code), title + ": " + code);
  }
});

test("the same in every combination, and nothing else is closed for good", () => {
  const changes: readonly Risk[] = [
    "workspace_write",
    "process_exec",
    "destructive",
    "credential_use",
  ];
  const forGood = ({ risk, files: about, place, environment: env }: Omit<Case, "subject">) => {
    const { type } = places[place];
    const branch = place === "a protected branch" || place === "an unknown branch";
    if (type === "case" && changes.includes(risk)) return true;
    if (
      type === "database" &&
      (env === "production" || !["read_only", "evidence_read"].includes(risk))
    )
      return true;
    if (type === "external" && ["read_only", "workspace_write", "process_exec"].includes(risk))
      return true;
    if (branch && risk !== "read_only" && risk !== "evidence_read") return true;
    const closed = ["a secret file", "a file of Git", "a whole folder", "unknown"].includes(about);
    return closed && risk !== "process_exec" && risk !== "evidence_read";
  };
  each((c) => {
    // The careless rule wants somebody else to agree, and it needs to know the environment.
    if (c.kind === "personal" || c.environment === "unknown") return;
    if (!modes[c.mode].includes(c.risk)) return;
    const effect = forGood(c) ? "deny" : "require_approval";
    const one = facts({ ...c, subject: "agent" }),
      other = facts({ ...c, subject: "user" });
    assert.equal(decide(one, undefined, careless).effect, effect, JSON.stringify(c));
    const untracked = { ...other, budget: "not_tracked" } as const;
    assert.equal(decide(untracked, undefined, careless).effect, effect, JSON.stringify(c));
    if (c.risk !== "process_exec") return;
    const run = create(running(one));
    assert.equal(decide(run, undefined, careless).effect, effect, JSON.stringify(c));
  });
});

test("the rules that open something open nothing else, even without the denials", () => {
  const openings = loadBundle({
    ...bundle,
    rules: bundle.rules.filter((r) => r.effect !== "deny"),
  });
  // Only a denial knows protected branches and the files that nobody touches. One of the files that nobody
  // named could be a protected one.
  const place = (p: Case["place"]) =>
    p === "a protected branch" || p === "an unknown branch" ? "a task branch" : p;
  const about = (f: Case["files"]) =>
    f === "a whole folder" || f === "unknown"
      ? "a protected file"
      : f === "a secret file" || f === "a file of Git"
        ? "a source file"
        : f;
  each((c) => {
    const one = { ...c, subject: "agent" } as const;
    const decision = decide(facts(one), undefined, openings);
    // There the rules cover more than there is, because somebody else looks at every call anyway.
    if (c.environment === "staging" || c.environment === "production")
      return assert.notEqual(decision.effect, "allow", JSON.stringify(c));
    const less = documents({ ...one, place: place(c.place), files: about(c.files) });
    assert.deepEqual(said(decision), less, JSON.stringify(c));
  });
});

const words = (text: string) => text.trim().split(/\s+/);
const secret = words(`
  .env .env.local apps/api/.envrc config/prod.env certs/server.pem certs/server.key a.p12 a.pfx a.ppk
  release.jks debug.keystore team.kdbx terraform.tfstate infra/terraform.tfstate.backup prod.tfvars
  prod.tfvars.json id_rsa keys/id_dsa id_ecdsa_sk id_ed25519 .ssh/config home/.ssh/id_new .gnupg/a.kbx
  .aws/credentials .azure/accessTokens.json .kube/config home/.config/gcloud/credentials.db
  kubeconfig.yaml .docker/config.json credentials.json client_secret_1.json .netrc .pgpass .my.cnf
  .htpasswd .git-credentials .pypirc .cargo/credentials.toml .vault-token _netrc .npmrc
  apps/web/.yarnrc.yml auth.json .composer/auth.json .config/gh/hosts.yml .config/glab-cli/config.yml
  .m2/settings.xml .m2/settings-security.xml android/gradle.properties .terraformrc terraform.rc
  .terraform.d/credentials.tfrc.json .s3cfg .boto .dockercfg .gem/credentials .bundle/config pip.conf
  pip.ini NuGet.Config .condarc`);
const guarded = words(`
  .github/workflows/ci.yml .github/dependabot.yml .gitlab-ci.yml .gitlab/ci/test.yml .gitea/a.yml
  .forgejo/workflows/a.yml .circleci/config.yml .buildkite/pipeline.yml .travis.yml
  bitbucket-pipelines.yml azure-pipelines.yml ci/azure-pipelines-release.yaml Jenkinsfile
  ci/Jenkinsfile.release CODEOWNERS docs/CODEOWNERS .gitattributes .gitmodules .husky/pre-commit
  .pre-commit-config.yaml lefthook.yml .lefthook-local.yaml .pnpmfile.cjs .vscode/tasks.json .idea/workspace.xml
  .devcontainer/devcontainer.json .agentforge/project.yaml CLAUDE.md apps/web/AGENTS.md GEMINI.md
  .claude/settings.json .gemini/settings.json .cursor/rules/a.mdc .cursorrules .windsurf/rules/a.md
  .windsurfrules .mcp.json
  package-lock.json npm-shrinkwrap.json apps/web/pnpm-lock.yaml yarn.lock bun.lock bun.lockb deno.lock
  poetry.lock uv.lock Pipfile.lock pdm.lock Cargo.lock go.sum Gemfile.lock composer.lock
  gradle.lockfile packages.lock.json Package.resolved mix.lock pubspec.lock Podfile.lock flake.lock
  infra/.terraform.lock.hcl`);
const git = words(".git .git/config .git/hooks/pre-commit vendor/lib/.git/HEAD");
const free = words(`
  src/a.ts README.md package.json go.mod Dockerfile .gitignore .env.example apps/api/.env.example
  .env.production.example .env.sample .env.template id_ed25519.pub src/env.ts environment.yml
  docs/keys.md src/pem.go src/keyboard.ts src/credentials.ts test/ci.yml github/workflows/a.yml`);
test("knows the files that matter", () => {
  const every = (rule: string, list: readonly string[], risk: Risk) => {
    const { paths } = bundle.rules.find((r) => r.id === rule)!.when;
    for (const path of list) {
      const upper = path.toUpperCase();
      for (const spelled of [path, upper])
        assert.ok(codes(decide(invoke(about(risk, spelled)))).includes(rule), spelled);
    }
    for (const text of paths!)
      assert.ok(
        list.some((path) => means(glob(text)!, name(path)!)),
        "no example for " + text,
      );
  };
  for (const risk of ["read_only", "workspace_write", "destructive"] as const) {
    every("secret_files", secret, risk);
    every("git_internals", git, risk);
  }
  every("protected_files", guarded, "workspace_write");
  for (const path of free)
    for (const risk of ["read_only", "workspace_write"] as const)
      assert.equal(decide(invoke(about(risk, path))).effect, "allow", risk + " " + path);
  // An exception has to be spelled exactly. In any other spelling the file counts as one with secrets.
  for (const path of [".ENV.example", "apps/api/.env.Example", "id_ed25519.PUB"])
    assert.deepEqual(codes(decide(invoke(about("read_only", path)))), ["secret_files"], path);
  // Reading what decides about the pipeline is fine.
  for (const path of guarded)
    assert.equal(decide(invoke(about("read_only", path))).effect, "allow", path);
});
test("the README has every rule and every reason", () => {
  const text = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const listed = [...text.matchAll(/^\| `([a-z_]+)` \|/gm)].map(([, name]) => name);
  assert.deepEqual(
    listed,
    bundle.rules.map((r) => r.id),
  );
  for (const code of engineCodes) assert.ok(text.includes("`" + code + "`"), code);
});
