// The environments that the collections run in, four for each collection. Only templates are in Git:
// they have no token, no session and no password. pnpm postman:sign-in writes a private copy with values
// for this machine.
import { exampleId } from "./contract.mjs";
import { identity } from "./collection.mjs";

const value = (key, value = "", description) => ({
  key,
  value,
  type: "default",
  enabled: true,
  ...(description && { description }),
});
const secret = (key) => ({ key, value: "", type: "secret", enabled: true });
export const people = ["olivia", "adam", "sara", "ben", "audrey", "max", "ivy", "hana", "noor"];
export const browsers = ["max", "max_second", "ivy"];
export const staff = [
  ...["petra", "otto", "sam", "ines", "selma", "simon"],
  ...["fiona", "aiko", "rene", "sunny", "pavel"],
];
// IDs that the reference requests use. The sign-in command replaces them with the example data.
const ids = {
  org_id: "org",
  user_id: "usr",
  user_olivia_id: "usr",
  user_sara_id: "usr",
  team_id: "team",
  project_id: "prj",
  environment_id: "env",
  invitation_id: "inv",
  service_identity_id: "svc",
  case_id: "case",
  evidence_id: "evd",
  verification_id: "vrf",
  export_id: "exp",
  handover_id: "hov",
  grant_id: "sup",
  approval_id: "apr",
  tenant_id: "tnt",
  session_id: "ses",
};
const environment = (name, values) => ({
  id: identity("environment " + name),
  name,
  values,
  _postman_variable_scope: "environment",
});
const guard = (stage) => [
  value(
    "stage",
    stage,
    "local and test send everything. staging only reads. production sends nothing.",
  ),
  value("allowed_hosts", "", "Staging only: hosts that may be asked, separated by commas."),
];
const session = (person) => [secret("session_" + person), secret("csrf_" + person)];
const examples = (stage, of) =>
  Object.entries(of).map(([key, prefix]) =>
    value(key, stage === "production" ? "" : exampleId(prefix)),
  );
const etag = value("etag", '"1"', "The version you read, with its quotation marks.");
const customer = (stage, addresses) => [
  ...guard(stage),
  value("base_url", addresses.api, "Address of the API, without a slash at the end."),
  value(
    "web_origin",
    addresses.web,
    "WEB_ORIGIN of the API. Requests with a session cookie name it.",
  ),
  value("issuer", addresses.issuer, "OIDC_ISSUER of the API."),
  value("client_id", "forge-cli", "The public client for command lines. It has no secret."),
  value("redirect_uri", "http://127.0.0.1/callback"),
  value("mail_url", addresses.mail, "The local inbox. Real deployments have none."),
  value("evidence_store", "unavailable", "Only the automated run sets synthetic."),
  secret("access_token"),
  ...people.flatMap((p) => [secret("token_" + p), secret("refresh_" + p), value("ends_" + p)]),
  secret("token_provisioner"),
  secret("token_pat"),
  ...browsers.flatMap(session),
  ...examples(stage, ids),
  value("setting_key", "auth.session.absolute_lifetime"),
  etag,
];
const staffIds = {
  org_id: "org",
  user_id: "usr",
  project_id: "prj",
  staff_id: "stf",
  role_grant_id: "sga",
  approval_id: "apr",
  review_id: "rvw",
  grant_id: "sup",
  notice_id: "ntc",
  audit_id: "pae",
  export_id: "aex",
  finding_id: "fnd",
  recovery_id: "rcv",
  authenticator_id: "atr",
  session_id: "ses",
};
const administration = (stage, addresses) => [
  ...guard(stage),
  value(
    "base_url",
    addresses.administration,
    "Address of the administration API, without a slash at the end.",
  ),
  value(
    "support_url",
    addresses.api,
    "Address of the customer API. Support reads there with a ticket.",
  ),
  value(
    "console_origin",
    addresses.console,
    "ADMIN_ORIGIN of the administration API. Every change names it.",
  ),
  value("issuer", addresses.issuer, "STAFF_OIDC_ISSUER of the administration API."),
  value("mail_url", addresses.mail, "The local inbox. Real deployments have none."),
  value(
    "emergency_access",
    "",
    "Not empty if the platform's owner has decided how long emergency access may last.",
  ),
  value(
    "customer_email",
    "",
    "For workflow 8: a customer's account that nobody else uses. It loses its password.",
  ),
  secret("session"),
  secret("csrf"),
  secret("ticket"),
  ...[...staff, "sunny_second", "spare"].flatMap(session),
  ...examples(stage, staffIds),
  value("setting_key", "customer.invitation.expiry"),
  etag,
];
const provider = "http://localhost:58080/realms/";
const mail = "http://localhost:58025";
const machine = { web: "http://localhost:3200", issuer: provider + "agentforge-customer", mail };
const office = { console: "http://127.0.0.1:3302", issuer: provider + "agentforge-staff", mail };
const nowhere = { administration: "", api: "", web: "", console: "", issuer: "", mail: "" };
export const environments = {
  "customer-local": environment(
    "AgentForge customer, local",
    customer("local", { ...machine, api: "http://localhost:3001" }),
  ),
  "customer-test": environment(
    "AgentForge customer, isolated test",
    customer("test", { ...machine, api: "http://localhost:3011" }),
  ),
  "customer-staging": environment("AgentForge customer, staging", customer("staging", nowhere)),
  "customer-production": environment(
    "AgentForge customer, production",
    customer("production", nowhere),
  ),
  "staff-local": environment(
    "AgentForge staff, local",
    administration("local", {
      ...office,
      administration: "http://127.0.0.1:3002",
      api: "http://localhost:3001",
    }),
  ),
  "staff-test": environment(
    "AgentForge staff, isolated test",
    administration("test", {
      ...office,
      administration: "http://127.0.0.1:3012",
      api: "http://localhost:3011",
    }),
  ),
  "staff-staging": environment("AgentForge staff, staging", administration("staging", nowhere)),
  "staff-production": environment(
    "AgentForge staff, production",
    administration("production", nowhere),
  ),
};
