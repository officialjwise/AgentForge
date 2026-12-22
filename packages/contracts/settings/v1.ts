// Contract only. Registry contents, evaluation and authorization belong to their services.
export type Scope = "platform" | "environment" | "organization" | "project" | "user";
export type Effect = "immediate" | "next_run" | "restart";
export type SettingType =
  | { type: "boolean"; default_value: boolean }
  | { type: "integer"; min: number; max: number; units: string; default_value: number }
  | { type: "enum"; allowed_values: readonly [string, ...string[]]; default_value: string };
export type Definition = SettingType & {
  key: string;
  description: string;
  owner: string;
  group: string;
  kind: "preference" | "policy";
  scopes: readonly [Scope, ...Scope[]];
  precedence: readonly Scope[];
  read_permission: string;
  write_permission: string;
  approval_class: "A" | "B" | "C" | "D" | null;
  validation: string;
  effect: Effect;
  audit_policy: string;
  lifecycle: "active" | "deprecated";
  nullable: boolean;
  override: "locked" | "restrict_only" | "allowed";
};
export interface Registry {
  schema_version: "1.0";
  revision: string;
  entries: readonly Definition[];
}
export type Value<D extends Definition> =
  | (D extends { type: "boolean" }
      ? boolean
      : D extends { type: "integer" }
        ? number
        : D extends { allowed_values: readonly (infer E)[] }
          ? E
          : never)
  | (D["nullable"] extends false ? never : null);
export type Assignment<D extends Definition> =
  { state: "unset" } | { state: "set"; value: Value<D> };
export type Effective<D extends Definition> = {
  key: D["key"];
  revision: string;
  scope: D["scopes"][number];
  source: Scope | "default";
  inherited: boolean;
  value: Value<D>;
  local: Assignment<D>;
  can_write: boolean;
  locked: boolean;
  restriction_reason?: string;
  effect: Effect;
};
export type Change<D extends Definition> = {
  key: D["key"];
  expected_revision: string;
  scope: D["scopes"][number];
  reason: string;
} & (
  | { action: "set"; value: Value<D> }
  | { action: "reset" }
  | { action: "rollback"; restore_revision: string }
);
export interface Proposal<D extends Definition> {
  id: string;
  change: Change<D>;
  before: Assignment<D>;
  after: Assignment<D>;
  approval_status: "pending" | "approved" | "rejected" | "expired" | "not_required";
  created_at: string;
  activated_revision: string | null;
}
