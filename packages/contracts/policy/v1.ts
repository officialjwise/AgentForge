// The rules of the policy engine and what it answers. Draft. The schemas next to this file are the
// contract; these types follow them.
// What each of them is about, and what the runtime calls it, stands in actions.v1.json.
export type Action =
  "tool.invoke" | "run.create" | "run.resume" | "run.settle" | "workspace.create" | "folder.open";
// An agent acts for the person who started its run. An agent of a program comes with a later version.
export type Subject = "user" | "agent" | "service";
// How a program is started. Nobody recognizes what an interpreter such as python does, so "program" does not
// mean harmless.
export type Way = "program" | "shell" | "terminal";
export type Mode = "ask" | "plan" | "edit" | "agent" | "autonomous" | "security" | "forensics";
// Given to a tool by an administrator, never by the server that offers the tool.
export type Risk =
  | "read_only"
  | "workspace_write"
  | "process_exec"
  | "external_side_effect"
  | "destructive"
  | "credential_use"
  | "evidence_read";
export type ResourceType =
  "workspace" | "repository" | "database" | "case" | "external" | "project" | "backend";
export type EnvironmentClass = "development" | "test" | "staging" | "production";
export type ApproverRole =
  "project_maintainer" | "project_admin" | "security_admin" | "org_admin" | "org_owner";
export type Effect = "allow" | "require_approval" | "deny";
export interface Obligations {
  readonly redact_output?: true;
  readonly max_output_bytes?: number;
  readonly dry_run_only?: true;
  readonly egress_policy?: "none" | "declared";
  readonly require_mfa_fresh?: true;
  readonly approver_role?: readonly ApproverRole[];
  readonly approver_count?: number;
  readonly separation_of_duties?: true;
  readonly approval_valid_seconds?: number;
}
export interface When {
  readonly actions?: readonly Action[];
  readonly subjects?: readonly Subject[];
  readonly modes?: readonly Mode[];
  readonly risks?: readonly Risk[];
  readonly starts?: readonly Way[];
  readonly resources?: readonly ResourceType[];
  readonly resource_ids?: readonly string[];
  readonly environments?: readonly (EnvironmentClass | "none")[];
  readonly branches?: readonly ("protected" | "unprotected")[];
  readonly branch_names?: readonly string[];
  readonly paths?: readonly string[];
  readonly except_paths?: readonly string[];
  readonly budgets?: readonly ("within" | "exhausted" | "not_tracked")[];
}
export interface Rule {
  readonly id: string;
  readonly reason: string;
  readonly effect: Effect;
  readonly when: When;
  readonly obligations?: Obligations;
}
export interface Bundle {
  readonly schema_version: "1.0";
  readonly bundle_id: string;
  readonly version: number;
  readonly scope: "platform" | "tenant";
  readonly tenant_id?: string;
  readonly rules: readonly Rule[];
}
export interface Reason {
  readonly source: "engine" | "platform" | "tenant";
  readonly code: string;
  readonly certain: boolean;
}
export interface Decision {
  readonly schema_version: "1.0";
  readonly evaluator: string;
  readonly effect: Effect;
  readonly reasons: readonly Reason[];
  readonly obligations: Obligations;
  readonly high_risk: boolean;
  readonly bundles: readonly (Pick<Bundle, "bundle_id" | "version" | "scope"> & {
    readonly hash: string;
  })[];
}

// What programs, persons and the policy service say to each other (exchange-v1.md).
export type RuntimeAction = Exclude<Action, "tool.invoke">;
// One step of the runtime, as the question names it and the permission repeats it.
export interface Step {
  readonly action: RuntimeAction;
  readonly tenant_id: string;
  readonly project_id: string | null;
  readonly principal_id: string;
  readonly resource: { readonly type: "workspace" | "project" | "backend"; readonly id: string };
  readonly request_hash: string;
  readonly starts?: Way;
  readonly run_id?: string;
  readonly attempt_id?: string;
  readonly previous_attempt_id?: string;
}
export interface Question extends Step {
  readonly schema_version: "1.0";
  readonly question_id: string;
  readonly ask: "may_this_be" | "now";
  readonly asked_id?: string;
  readonly content?: object;
}
export interface Permission extends Step {
  readonly schema_version: "1.0";
  readonly permission_id: string;
  readonly question_id: string;
  readonly program_id: string;
  readonly decision_id: string;
  readonly approval_id: string | null;
  // Who asked for this very step, and not what kind of ID the principal has.
  readonly principal_type: Subject;
  readonly mode: Mode;
  readonly call_hash: string;
  readonly obligations: Pick<
    Obligations,
    "egress_policy" | "max_output_bytes" | "redact_output" | "dry_run_only"
  >;
  readonly given_at: string;
  readonly expires_at: string;
  readonly seconds_left: number;
}
type Said<Outcome extends string, More> = {
  readonly schema_version: "1.0";
  readonly question_id: string;
  readonly outcome: Outcome;
} & More;
interface Decided {
  readonly decision_id: string;
  readonly reasons: readonly Reason[];
}
export type Answer =
  | Said<"allowed" | "denied", Decided>
  | Said<
      "needs_approval",
      Decided & {
        readonly approval: {
          readonly approval_id: string;
          readonly state: "open" | "agreed";
          readonly expires_at: string;
        } | null;
      }
    >
  | Said<"refused", { readonly code: string }>
  | Said<"permission", { readonly permission: Permission }>;
// Says that an attempt to start or to resume a run is over.
export interface Ending {
  readonly schema_version: "1.0";
  readonly tenant_id: string;
  readonly run_id: string;
  readonly attempt_id: string;
}
export interface EndingAnswer {
  readonly schema_version: "1.0";
  readonly attempt_id: string;
  readonly outcome: "noted" | "not_found";
}
// Asks how a request stands.
export interface Look {
  readonly schema_version: "1.0";
  readonly tenant_id: string;
  readonly approval_id: string;
}
export type LookAnswer = { readonly schema_version: "1.0"; readonly approval_id: string } & (
  | { readonly outcome: "open" | "agreed"; readonly expires_at: string }
  | { readonly outcome: "refused"; readonly code: string }
);
export interface Asked {
  readonly schema_version: "1.0";
  readonly asked_id: string;
  readonly tenant_id: string;
  readonly principal_id: string;
  readonly environment_id: string | null;
  readonly session_ref: string;
  readonly mfa_fresh: boolean;
  readonly asked_at: string;
  readonly expires_at: string;
  readonly asked_hash: string;
}
export interface ApprovalRequest {
  readonly domain: "agentforge/approval-request/v1";
  readonly approval_id: string;
  readonly decision_id: string;
  readonly tenant_id: string;
  readonly project_id: string | null;
  readonly call_hash: string;
  readonly shown_hash: string;
  readonly asked_by: readonly string[];
  readonly approver_role: readonly ApproverRole[];
  readonly approver_count: number;
  readonly separation_of_duties: true;
  readonly require_mfa_fresh: boolean;
  readonly opened_at: string;
  readonly expires_at: string;
  readonly nonce: string;
}
export interface Shown {
  readonly call: object;
  readonly content: object | null;
  readonly reasons: readonly { readonly code: string; readonly reason: string }[];
  readonly notes: readonly ("input_not_shown" | "program_not_recognized")[];
}
