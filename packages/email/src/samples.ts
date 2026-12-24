// Made-up values for every message: for previews, the gallery and the tests. The people, the
// organization and the addresses do not exist (.test and 203.0.113.0/24 are reserved for examples).
export const reader = {
  name: "Ama Mensah",
  email: "ama.mensah@northwind.test",
  time_zone: "Africa/Accra",
} as const;
const web = "https://app.agentforge.test";
const time = "2026-12-22T14:05:00.000Z";
const later = "2026-12-29T14:05:00.000Z";
const ip_address = "203.0.113.7";
const organization = "Northwind Labs";
const link = web + "/northwind-labs";
const token = "example-not-a-real-token";
const reference = "AF-EXAMPLE-0001";
export const samples: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "account.welcome": { link: web + "/" },
  "account.verify_email": { link: web + "/example?token=" + token, link_expiry: 3600 },
  "account.email_verified": { time },
  "account.password_reset": { link: web + "/example?token=" + token, link_expiry: 1800 },
  "account.password_changed": { time, ip_address },
  "account.email_change": { link: web + "/example?token=" + token, link_expiry: 1800 },
  "account.email_changed": { time },
  "account.recovery": {
    required_steps: "Choose a new password, Set up an authenticator app",
    link: web + "/example?token=" + token,
    link_expiry: 14400,
  },
  "account.created": { time },
  "account.new_device": { device: "Firefox on Windows", time, ip_address },
  "account.suspicious_sign_in": {
    activity: "Two sign-ins from distant places within an hour",
    time,
    ip_address,
  },
  "account.mfa_enabled": { method: "authenticator_app", time, ip_address },
  "account.mfa_disabled": { method: "passkey", time, ip_address },
  "account.recovery_codes": { time, ip_address },
  "account.locked": { time, ip_address },
  "account.session_ended": { sessions: 2, time },
  "account.provider_link": {
    provider: "GitHub",
    link: web + "/example?token=" + token,
    link_expiry: 1800,
  },
  "account.provider_linked": { provider: "GitHub", time, ip_address },
  "account.provider_unlinked": { provider: "Google", time, ip_address },
  "organization.invitation": {
    link: web + "/auth/invitation#token=" + token,
    expires_at: later,
    organization,
    role: "member",
    invited_by: "Kofi Boateng",
  },
  "organization.invitation_accepted": {
    organization,
    member: "Esi Owusu",
    role: "member",
    link: link + "/members",
  },
  "team.member_added": {
    organization,
    team: "Payments",
    by: "Kofi Boateng",
    link: link + "/teams",
  },
  "member.role_changed": {
    organization,
    role: "org_admin",
    former_role: "member",
    by: "Kofi Boateng",
    time,
  },
  "member.removed": { organization, time },
  "project.member_added": {
    organization,
    project: "Invoice service",
    role: "project_developer",
    by: "Kofi Boateng",
    link: link + "/projects",
  },
  "organization.ownership_changed": {
    organization,
    member: "Esi Owusu",
    role: "org_owner",
    former_role: "org_admin",
    by: "Kofi Boateng",
    time,
  },
  "organization.suspended": {
    organization,
    reason: "Unusual use of the service",
    reference,
    time,
  },
  "organization.reinstated": { organization, reference, time },
  "staff.invitation": {
    required_steps: "Choose a new password, Add a passkey",
    link:
      "https://id.agentforge.test/realms/agentforge-staff/login-actions/action-token?key=" + token,
    link_expiry: 14400,
  },
  "approval.requested": {
    operation: "Restore an organization",
    class: "C, needs an independent approver",
    requested_by: "Yaw Darko",
    expires_at: later,
    link: "https://console.agentforge.test/approvals/example",
  },
  "approval.held": {
    operation: "Reinstate an organization",
    class: "B",
    requested_by: "Yaw Darko",
    executes_at: later,
    link: "https://console.agentforge.test/approvals/example",
  },
  "approval.approved": {
    operation: "Restore an organization",
    decided_by: "Abena Asante",
    reason: "Checked against the support case",
    time,
    link: "https://console.agentforge.test/approvals/example",
  },
  "approval.rejected": {
    operation: "Restore an organization",
    decided_by: "Abena Asante",
    reason: "The support case is closed",
    time,
    link: "https://console.agentforge.test/approvals/example",
  },
  "access.requested": {
    organization,
    requested_by: "Efua Sarpong",
    purpose: "Find out why the last deployment of the invoice service is not shown",
    scope: "The project Invoice service, read only",
    duration: 14400,
    expires_at: later,
    link,
  },
  "access.privileged": {
    organization,
    phase: "started",
    scope: "Settings of the project Invoice service, read only",
    starts_at: time,
    ends_at: later,
    reference,
  },
  "access.emergency": {
    organization,
    scope: "The organization and its settings",
    reason: "Nobody in the organization can sign in",
    starts_at: time,
    ends_at: later,
    reference,
  },
  "staff.role_changed": {
    role: "Security operations",
    former_role: "Support specialist",
    by: "Yaw Darko",
    time,
  },
  "staff.authenticator_changed": {
    change: "Passkey removed",
    name: "Laptop at the office",
    time,
  },
  "staff.address_changed": { time },
  "staff.recovery_changed": {
    change: "Another key and other contacts",
    time,
    link: "https://console.agentforge.test/recovery",
  },
  "staff.recovery": {
    outcome: "Abena Asante becomes a platform owner",
    reason: "The only owner has left the company",
    effective_at: later,
    link: "https://console.agentforge.test/recovery",
  },
  "member.security_intervention": {
    organization,
    person: "Kofi Boateng",
    intervention: "The account was disabled",
    reference,
    time,
  },
  "account.security_intervention": {
    intervention: "All your sessions were ended",
    next_step: "Choose a new password the next time you sign in.",
    reference,
    time,
  },
};
