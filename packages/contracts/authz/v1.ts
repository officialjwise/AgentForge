// Who is calling and what was decided, as one part of the control plane tells another. The schemas
// next to this file are the contract; these types follow them.
export interface Principal {
  readonly type: "user" | "service";
  readonly id: string;
  readonly issuer: string;
  readonly client_id: string;
  readonly session_ref: string | null;
  readonly auth_time: string | null;
  readonly mfa: { readonly fresh: boolean; readonly method_class: string } | null;
  readonly tenant_memberships: readonly string[];
}
export interface Decision {
  readonly decision_id: string;
  // Open: anything other than "allow" is not a permission.
  readonly effect: string;
  readonly reason_code: string;
  readonly policy_version: string;
  readonly action: string;
  readonly resource: { readonly type: string; readonly id: string; readonly tenant_id: string };
  readonly obligations: readonly string[];
}
