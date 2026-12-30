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
