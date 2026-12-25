// What each message says. The catalogue names its variables; here they become sentences.
//
// Wording: short sentences in sentence case. A security message says what happened, when, and what
// to do if it was not the reader. It never links to a sign-in page, so nobody learns to follow such
// links. No support address appears, because none is configured.
import type { Audience, Block, Fact } from "./document.ts";
import type { Translate } from "./format.ts";

export interface Content {
  readonly heading: string;
  readonly blocks: readonly Block[];
  readonly reason: string;
  // Left out of the message that goes to an address nobody has verified. The name comes from a
  // registration form, so anyone could use it to put words into a message to a stranger.
  readonly greeting?: false;
}
type Values<R extends string, O extends string> = Readonly<
  Record<R, string> & Partial<Record<O, string>>
>;
export type Template = (
  values: Values<string, string>,
  t: Translate,
  audience: Audience,
) => Content;
// The first list names the required variables, the second the optional ones.
const define = <R extends string = never, O extends string = never>(
  template: (values: Values<R, O>, t: Translate, audience: Audience) => Content,
) => template as unknown as Template;

const text = (value: string): Block => ({ type: "text", text: value });
const note = (value: string): Block => ({ type: "text", text: value, muted: true });
const facts = (...rows: readonly (Fact | undefined)[]): Block => ({
  type: "facts",
  rows: rows.filter((r) => r !== undefined),
});
const fact = (label: string, value: string | undefined) =>
  value === undefined ? undefined : { label, value };
const action = (t: Translate, label: string, url: string): Block => ({
  type: "button",
  label,
  url,
  hint: t("Or open this address in your browser:"),
});
const warning = (title: string, value: string): Block => ({
  type: "notice",
  tone: "warning",
  title,
  text: value,
});
const calm = (title: string, value: string): Block => ({
  type: "notice",
  tone: "neutral",
  title,
  text: value,
});
const mine = (t: Translate, audience: Audience) =>
  audience === "staff"
    ? t("You get this email because it concerns the security of your AgentForge staff account.")
    : t("You get this email because it concerns the security of your AgentForge account.");
const membership = (t: Translate, organization: string) =>
  t("You get this email because you belong to {organization} on AgentForge.", { organization });
const once = (t: Translate, expiry: string) =>
  t("The link works once and expires after {expiry}.", { expiry });
const intruder = (t: Translate, audience: Audience) =>
  warning(
    t("Wasn’t you?"),
    audience === "staff"
      ? t("Tell AgentForge platform security right away.")
      : t(
          "Go to AgentForge yourself, without using a link from an email. Choose “Forgot password?” on the sign-in page and set a new password. Then end the sessions you don’t recognize in your account.",
        ),
  );
const methods = {
  authenticator_app: {
    added: "An authenticator app was added",
    gone: "An authenticator app was removed",
  },
  passkey: { added: "A passkey was added", gone: "A passkey was removed" },
  // For a kind of credential this file does not know yet.
  other: { added: "A sign-in method was added or changed", gone: "A sign-in method was removed" },
} as const;
const method = (value: string) => {
  const known = methods[value as keyof typeof methods];
  if (!known) throw Error("Unknown sign-in method");
  return known;
};

export const templates: Readonly<Record<string, Template>> = {
  "account.welcome": define<"link">(({ link }, t) => ({
    heading: t("Welcome to AgentForge"),
    blocks: [
      text(t("Your account is ready. This is how to get started:")),
      {
        type: "steps",
        items: [
          t("Create an organization, or open an invitation you received."),
          t("Invite the people you work with and give each of them a role."),
          t("Create your first project."),
        ],
      },
      action(t, t("Open AgentForge"), link),
    ],
    reason: t("You get this email because an AgentForge account was created with this address."),
  })),
  "account.verify_email": define<"link" | "link_expiry">(({ link, link_expiry }, t) => ({
    greeting: false,
    heading: t("Verify your email address"),
    blocks: [
      text(t("Confirm that this address is yours to continue with your AgentForge account.")),
      action(t, t("Verify email address"), link),
      note(t("The link expires after {expiry}.", { expiry: link_expiry })),
      calm(
        t("Didn’t ask for this?"),
        t("You can ignore this email. Nobody can use this address until the link is opened."),
      ),
    ],
    reason: t("You get this email because this address was entered on AgentForge."),
  })),
  "account.email_verified": define<"time">(({ time }, t, audience) => ({
    heading: t("Your email address is verified"),
    blocks: [
      text(t("You can now sign in to AgentForge with this address.")),
      facts(fact(t("Time"), time)),
    ],
    reason: mine(t, audience),
  })),
  "account.password_reset": define<"link" | "link_expiry">(({ link, link_expiry }, t) => ({
    heading: t("Reset your password"),
    blocks: [
      text(t("Somebody asked for a new password for your AgentForge account.")),
      action(t, t("Choose a new password"), link),
      note(once(t, link_expiry)),
      calm(
        t("Didn’t ask for this?"),
        t("You can ignore this email. Your password stays the same."),
      ),
    ],
    reason: t("You get this email because a password reset was requested for this address."),
  })),
  "account.password_changed": define<"time", "ip_address">(({ time, ip_address }, t, audience) => ({
    // Also sent for the first password, so the words fit both cases.
    heading: t("Your account has a new password"),
    blocks: [
      text(t("If you chose it yourself, there is nothing to do.")),
      facts(fact(t("Time"), time), fact(t("Network address"), ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.email_change": define<"link" | "link_expiry">(({ link, link_expiry }, t) => ({
    greeting: false,
    heading: t("Confirm your new email address"),
    blocks: [
      text(
        t(
          "Confirm that this address is yours to use it for your AgentForge account. Until then, the account keeps its current address.",
        ),
      ),
      action(t, t("Confirm new address"), link),
      note(t("The link expires after {expiry}.", { expiry: link_expiry })),
      calm(t("Didn’t ask for this?"), t("You can ignore this email. Nothing changes.")),
    ],
    reason: t("You get this email because this address was entered on AgentForge."),
  })),
  "account.email_changed": define<"time">(({ time }, t) => ({
    heading: t("Your email address was changed"),
    blocks: [
      text(
        t(
          "Your AgentForge account now has a different email address. You can no longer sign in with this one.",
        ),
      ),
      facts(fact(t("Time"), time)),
      warning(
        t("Wasn’t you?"),
        t(
          "Somebody may have access to your account. Tell an administrator of your organization right away.",
        ),
      ),
    ],
    reason: t("You get this email because this was the address of an AgentForge account."),
  })),
  "account.recovery": define<"required_steps" | "link" | "link_expiry">(
    ({ required_steps, link, link_expiry }, t, audience) => ({
      heading: t("Finish securing your account"),
      blocks: [
        text(t("An administrator asked you to complete these steps for your AgentForge account:")),
        facts(fact(t("Steps"), required_steps)),
        action(t, t("Continue"), link),
        note(once(t, link_expiry)),
        calm(t("Weren’t expecting this?"), t("Ask the administrator before you open the link.")),
      ],
      reason: mine(t, audience),
    }),
  ),
  "account.created": define<"time">(({ time }, t) => ({
    heading: t("Your account was created"),
    blocks: [text(t("Your AgentForge account is ready to use.")), facts(fact(t("Time"), time))],
    reason: t("You get this email because an AgentForge account was created with this address."),
  })),
  "account.new_device": define<"device" | "time", "ip_address">(
    ({ device, time, ip_address }, t, audience) => ({
      heading: t("New sign-in to your account"),
      blocks: [
        text(t("Your account was used on a device we haven’t seen before.")),
        facts(
          fact(t("Device"), device),
          fact(t("Time"), time),
          fact(t("Network address"), ip_address),
        ),
        intruder(t, audience),
      ],
      reason: mine(t, audience),
    }),
  ),
  "account.suspicious_sign_in": define<"activity" | "time", "ip_address">(
    ({ activity, time, ip_address }, t, audience) => ({
      heading: t("Check a sign-in to your account"),
      blocks: [
        text(t("Something about this sign-in was unusual. Check whether it was you.")),
        facts(
          fact(t("What was unusual"), activity),
          fact(t("Time"), time),
          fact(t("Network address"), ip_address),
        ),
        intruder(t, audience),
      ],
      reason: mine(t, audience),
    }),
  ),
  "account.mfa_enabled": define<"method" | "time", "ip_address">((v, t, audience) => ({
    heading: t(method(v.method).added),
    blocks: [
      text(
        v.method === "other"
          ? t("Your account settings list every way to sign in to your AgentForge account.")
          : t("You can now use it as the second step when you sign in to AgentForge."),
      ),
      facts(fact(t("Time"), v.time), fact(t("Network address"), v.ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.mfa_disabled": define<"method" | "time", "ip_address">((v, t, audience) => ({
    heading: t(method(v.method).gone),
    blocks: [
      text(
        t(
          // A password alone never opens the account of a member of staff.
          audience === "staff"
            ? "It no longer works for your AgentForge staff account."
            : "It no longer works as a second step for your AgentForge account. If no other second step is left, a password alone opens the account.",
        ),
      ),
      facts(fact(t("Time"), v.time), fact(t("Network address"), v.ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.recovery_codes": define<"time", "ip_address">(({ time, ip_address }, t, audience) => ({
    heading: t("New recovery codes were created"),
    blocks: [
      text(
        t(
          "Recovery codes let you sign in when you don’t have your second step at hand. Earlier codes no longer work. Keep the new ones somewhere safe.",
        ),
      ),
      facts(fact(t("Time"), time), fact(t("Network address"), ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.locked": define<"time", "ip_address">(({ time, ip_address }, t, audience) => ({
    heading: t("Sign-in is paused"),
    blocks: [
      text(
        t(
          "There were several failed attempts to sign in to your AgentForge account. To protect it, nobody can sign in for a short time. You can try again later.",
        ),
      ),
      facts(fact(t("Time"), time), fact(t("Network address"), ip_address)),
      warning(
        t("Wasn’t you?"),
        audience === "staff"
          ? t("Tell AgentForge platform security right away.")
          : t(
              "Somebody may be guessing your password. When you can sign in again, choose a new one and add a second sign-in step.",
            ),
      ),
    ],
    reason: mine(t, audience),
  })),
  "account.session_ended": define<"sessions" | "time">(({ sessions, time }, t, audience) => ({
    heading: t("You were signed out elsewhere"),
    blocks: [
      text(
        t(
          "The sessions you ended can no longer be used. To work on those devices again, sign in again.",
        ),
      ),
      facts(fact(t("Sessions ended"), sessions), fact(t("Time"), time)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.provider_link": define<"provider" | "link" | "link_expiry">(
    ({ provider, link, link_expiry }, t, audience) => ({
      heading: t("Confirm {provider} sign-in", { provider }),
      blocks: [
        text(
          t(
            "Somebody signed in with {provider} and wants to use it for your AgentForge account. Confirm it only if that was you.",
            { provider },
          ),
        ),
        action(t, t("Connect {provider}", { provider }), link),
        note(once(t, link_expiry)),
        warning(
          t("Wasn’t you?"),
          t("Don’t open the link. Without it, nothing is connected to your account."),
        ),
      ],
      reason: mine(t, audience),
    }),
  ),
  "account.provider_linked": define<"time", "provider" | "ip_address">((v, t, audience) => ({
    heading: v.provider
      ? t("{provider} was connected", { provider: v.provider })
      : t("A sign-in provider was connected"),
    blocks: [
      text(t("It can now be used to sign in to your AgentForge account.")),
      facts(fact(t("Time"), v.time), fact(t("Network address"), v.ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "account.provider_unlinked": define<"time", "provider" | "ip_address">((v, t, audience) => ({
    heading: v.provider
      ? t("{provider} was disconnected", { provider: v.provider })
      : t("A sign-in provider was disconnected"),
    blocks: [
      text(t("It can no longer be used to sign in to your AgentForge account.")),
      facts(fact(t("Time"), v.time), fact(t("Network address"), v.ip_address)),
      intruder(t, audience),
    ],
    reason: mine(t, audience),
  })),
  "organization.invitation": define<"link" | "expires_at" | "organization" | "role", "invited_by">(
    ({ link, expires_at, organization, role, invited_by }, t) => ({
      heading: t("Join {organization}", { organization }),
      blocks: [
        text(
          invited_by
            ? t("{invited_by} invited you to join {organization} on AgentForge.", {
                invited_by,
                organization,
              })
            : t("You are invited to join {organization} on AgentForge.", { organization }),
        ),
        facts(
          fact(t("Organization"), organization),
          fact(t("Your role"), role),
          fact(t("Valid until"), expires_at),
        ),
        action(t, t("View invitation"), link),
        note(
          t(
            "Only you can accept it: AgentForge asks you to sign in with the address this email was sent to.",
          ),
        ),
        calm(
          t("Don’t know this organization?"),
          t("You can ignore this email. You join only if you accept."),
        ),
      ],
      reason: t("You get this email because somebody invited this address to AgentForge."),
    }),
  ),
  "organization.invitation_accepted": define<"organization" | "member" | "role" | "link">(
    ({ organization, member, role, link }, t) => ({
      heading: t("{member} joined {organization}", { member, organization }),
      blocks: [
        { type: "status", tone: "success", label: t("Invitation accepted") },
        facts(
          fact(t("New member"), member),
          fact(t("Organization"), organization),
          fact(t("Role"), role),
        ),
        action(t, t("View members"), link),
      ],
      reason: t("You get this email because you sent the invitation."),
    }),
  ),
  "team.member_added": define<"organization" | "team" | "link", "by">(
    ({ organization, team, by, link }, t) => ({
      heading: t("You joined the team {team}", { team }),
      blocks: [
        text(
          by
            ? t("{by} added you to a team in {organization}.", { by, organization })
            : t("You were added to a team in {organization}.", { organization }),
        ),
        facts(fact(t("Team"), team), fact(t("Organization"), organization)),
        action(t, t("View team"), link),
      ],
      reason: membership(t, organization),
    }),
  ),
  "member.role_changed": define<"organization" | "role" | "former_role" | "time", "by">(
    ({ organization, role, former_role, by, time }, t) => ({
      heading: t("Your role changed"),
      blocks: [
        text(
          by
            ? t("{by} changed your role in {organization}. It applies right away.", {
                by,
                organization,
              })
            : t("Your role in {organization} was changed. It applies right away.", {
                organization,
              }),
        ),
        facts(
          fact(t("New role"), role),
          fact(t("Former role"), former_role),
          fact(t("Time"), time),
        ),
        calm(
          t("Weren’t expecting this?"),
          t("Ask an administrator of {organization}.", { organization }),
        ),
      ],
      reason: membership(t, organization),
    }),
  ),
  "member.removed": define<"organization" | "time">(({ organization, time }, t) => ({
    heading: t("Your access to {organization} ended", { organization }),
    blocks: [
      text(
        t(
          "You are no longer a member of {organization}. This includes its teams, projects and cases. Your AgentForge account and your other organizations stay as they are.",
          { organization },
        ),
      ),
      facts(fact(t("Organization"), organization), fact(t("Time"), time)),
      calm(
        t("Think this is a mistake?"),
        t("Ask an administrator of {organization}.", { organization }),
      ),
    ],
    reason: t("You get this email because you belonged to {organization} on AgentForge.", {
      organization,
    }),
  })),
  "project.member_added": define<"organization" | "project" | "role" | "link", "by">(
    ({ organization, project, role, by, link }, t) => ({
      heading: t("You now have access to {project}", { project }),
      blocks: [
        text(
          by
            ? t("{by} added you to a project in {organization}.", { by, organization })
            : t("You were added to a project in {organization}.", { organization }),
        ),
        facts(
          fact(t("Project"), project),
          fact(t("Organization"), organization),
          fact(t("Your role"), role),
        ),
        action(t, t("Open project"), link),
      ],
      reason: membership(t, organization),
    }),
  ),
  "organization.ownership_changed": define<
    "organization" | "member" | "role" | "former_role" | "time",
    "by"
  >(({ organization, member, role, former_role, by, time }, t) => ({
    heading: t("The owners of {organization} changed", { organization }),
    blocks: [
      text(
        by
          ? t("{by} changed the role of {member}. Owners control the whole organization.", {
              by,
              member,
            })
          : t("The role of {member} was changed. Owners control the whole organization.", {
              member,
            }),
      ),
      facts(
        fact(t("Member"), member),
        fact(t("New role"), role),
        fact(t("Former role"), former_role),
        fact(t("Time"), time),
      ),
      warning(
        t("Weren’t expecting this?"),
        t("Check the owners of {organization} in AgentForge now.", { organization }),
      ),
    ],
    reason: t("You get this email because you are an owner of {organization} on AgentForge.", {
      organization,
    }),
  })),
  "organization.suspended": define<"organization" | "reference" | "time", "reason">(
    ({ organization, reference, reason, time }, t) => ({
      heading: t("{organization} is suspended", { organization }),
      blocks: [
        { type: "status", tone: "danger", label: t("Suspended") },
        text(t("Nobody can use the organization until it is reinstated. Its data is kept.")),
        facts(fact(t("Reason"), reason), fact(t("Reference"), reference), fact(t("Time"), time)),
      ],
      reason: t("You get this email because you are an owner of {organization} on AgentForge.", {
        organization,
      }),
    }),
  ),
  "organization.reinstated": define<"organization" | "reference" | "time">(
    ({ organization, reference, time }, t) => ({
      heading: t("{organization} is active again", { organization }),
      blocks: [
        { type: "status", tone: "success", label: t("Active") },
        text(t("Everybody can use the organization again, with the same roles as before.")),
        facts(fact(t("Reference"), reference), fact(t("Time"), time)),
      ],
      reason: t("You get this email because you are an owner of {organization} on AgentForge.", {
        organization,
      }),
    }),
  ),
  "staff.invitation": define<"required_steps" | "link" | "link_expiry">(
    ({ required_steps, link, link_expiry }, t) => ({
      heading: t("Set up your staff account"),
      blocks: [
        text(
          t("You have an account for AgentForge platform administration. Complete these steps:"),
        ),
        facts(fact(t("Steps"), required_steps)),
        action(t, t("Set up account"), link),
        note(once(t, link_expiry)),
        note(t("You need a passkey to finish. Staff accounts have no recovery codes.")),
        warning(
          t("Weren’t expecting this?"),
          t("Don’t open the link. Tell AgentForge platform security."),
        ),
      ],
      reason: t("You get this email because this address belongs to an AgentForge staff account."),
    }),
  ),
  "approval.requested": define<"operation" | "class" | "requested_by" | "expires_at" | "link">(
    (v, t) => ({
      heading: t("A decision is waiting for you"),
      blocks: [
        { type: "status", tone: "pending", label: t("Waiting for approval") },
        facts(
          fact(t("Action"), v.operation),
          fact(t("Class"), v.class),
          fact(t("Requested by"), v.requested_by),
          fact(t("Decide before"), v.expires_at),
        ),
        action(t, t("Review request"), v.link),
        note(t("You approve or reject it in the console, never by email.")),
      ],
      reason: t("You get this email because your staff role may decide on this request."),
    }),
  ),
  "approval.held": define<"operation" | "class" | "requested_by" | "executes_at" | "link">(
    (v, t) => ({
      heading: t("A change is held back"),
      blocks: [
        { type: "status", tone: "pending", label: t("Held back") },
        text(
          t(
            "Nobody else can approve this change, so it waits. It is carried out at the time below unless somebody stops it.",
          ),
        ),
        facts(
          fact(t("Action"), v.operation),
          fact(t("Class"), v.class),
          fact(t("Requested by"), v.requested_by),
          fact(t("Carried out"), v.executes_at),
        ),
        action(t, t("Review request"), v.link),
        warning(
          t("Weren’t expecting this?"),
          t("Stop the change in the console and tell AgentForge platform security."),
        ),
      ],
      reason: t(
        "You get this email because you made this request or oversee AgentForge platform administration.",
      ),
    }),
  ),
  "approval.approved": define<"operation" | "decided_by" | "time" | "link", "reason">((v, t) => ({
    heading: t("Your request was approved"),
    blocks: [
      { type: "status", tone: "success", label: t("Approved") },
      facts(
        fact(t("Action"), v.operation),
        fact(t("Decided by"), v.decided_by),
        fact(t("Reason"), v.reason),
        fact(t("Time"), v.time),
      ),
      action(t, t("View request"), v.link),
    ],
    reason: t("You get this email because you made this request."),
  })),
  "approval.rejected": define<"operation" | "decided_by" | "time" | "link", "reason">((v, t) => ({
    heading: t("Your request was not approved"),
    blocks: [
      { type: "status", tone: "danger", label: t("Not approved") },
      facts(
        fact(t("Action"), v.operation),
        fact(t("Decided by"), v.decided_by),
        fact(t("Reason"), v.reason),
        fact(t("Time"), v.time),
      ),
      action(t, t("View request"), v.link),
    ],
    reason: t("You get this email because you made this request."),
  })),
  "access.requested": define<
    "organization" | "requested_by" | "purpose" | "scope" | "duration" | "expires_at" | "link"
  >((v, t) => ({
    heading: t("Support asks for access"),
    blocks: [
      { type: "status", tone: "pending", label: t("Waiting for your decision") },
      text(
        t(
          "AgentForge support would like to look at a part of {organization}. Support sees nothing until you agree, and can never change anything.",
          { organization: v.organization },
        ),
      ),
      facts(
        fact(t("Requested by"), v.requested_by),
        fact(t("Purpose"), v.purpose),
        fact(t("Limited to"), v.scope),
        fact(t("For"), v.duration),
        fact(t("Decide before"), v.expires_at),
      ),
      action(t, t("Review request"), v.link),
      note(t("You agree or decline in AgentForge, never by email.")),
    ],
    reason: t(
      "You get this email because you are responsible for the security of {organization} on AgentForge.",
      { organization: v.organization },
    ),
  })),
  "access.privileged": define<
    "organization" | "phase" | "scope" | "starts_at" | "ends_at" | "reference"
  >(({ organization, phase, scope, starts_at, ends_at, reference }, t) => ({
    heading: phase === "ended" ? t("Support access ended") : t("Support access started"),
    blocks: [
      text(
        phase === "ended"
          ? t("AgentForge support can no longer see anything in {organization}.", { organization })
          : t(
              "AgentForge support can now see the part of {organization} that you agreed to. You can end this access at any time.",
              { organization },
            ),
      ),
      facts(
        fact(t("Limited to"), scope),
        fact(t("From"), starts_at),
        fact(t("Until"), ends_at),
        fact(t("Reference"), reference),
      ),
    ],
    reason: t(
      "You get this email because you are responsible for the security of {organization} on AgentForge.",
      { organization },
    ),
  })),
  "access.emergency": define<
    "organization" | "scope" | "reason" | "starts_at" | "ends_at" | "reference"
  >(({ organization, scope, reason, starts_at, ends_at, reference }, t) => ({
    heading: t("Emergency access was authorized"),
    blocks: [
      text(
        t(
          "AgentForge authorized emergency access to {organization} without asking first. It ends by itself, and every use is recorded.",
          { organization },
        ),
      ),
      facts(
        fact(t("Reason"), reason),
        fact(t("Limited to"), scope),
        fact(t("From"), starts_at),
        fact(t("Until"), ends_at),
        fact(t("Reference"), reference),
      ),
    ],
    reason: t(
      "You get this email because you are responsible for the security of {organization} on AgentForge.",
      { organization },
    ),
  })),
  "staff.role_changed": define<"role" | "former_role" | "time", "by">((v, t) => ({
    heading: t("Your staff role changed"),
    blocks: [
      text(t("The change applies right away.")),
      facts(
        fact(t("New role"), v.role),
        fact(t("Former role"), v.former_role),
        fact(t("Changed by"), v.by),
        fact(t("Time"), v.time),
      ),
      warning(t("Weren’t expecting this?"), t("Tell AgentForge platform security right away.")),
    ],
    reason: t("You get this email because you have an AgentForge staff account."),
  })),
  // It has no link: whoever expects one here is easier to deceive with a copy of it.
  "staff.authenticator_changed": define<"change" | "time", "name">((v, t) => ({
    heading: t("How you sign in changed"),
    blocks: [
      text(t("The change applies right away.")),
      facts(fact(t("Change"), v.change), fact(t("Name"), v.name), fact(t("Time"), v.time)),
      warning(t("Weren’t expecting this?"), t("Tell AgentForge platform security right away.")),
    ],
    reason: t("You get this email because you have an AgentForge staff account."),
  })),
  "staff.address_changed": define<"time">(({ time }, t) => ({
    heading: t("Your email address was changed"),
    blocks: [
      text(
        t(
          "Your AgentForge staff account now has a different email address. Messages about your account no longer go to this one.",
        ),
      ),
      facts(fact(t("Time"), time)),
      warning(
        t("Wasn’t you?"),
        t(
          "Somebody may have access to your account. Tell AgentForge platform security right away.",
        ),
      ),
    ],
    reason: t("You get this email because this was the address of an AgentForge staff account."),
  })),
  // Without a link this and the next one go to somebody outside of the staff, whom the owner of the
  // platform named.
  "staff.recovery_changed": define<"change" | "time", "link">((v, t) => ({
    heading: t("The recovery settings changed"),
    blocks: [
      text(
        t(
          "A recovery gives somebody a role in AgentForge platform administration, without the approval of the staff. What it takes to begin one, or who hears of it, is no longer the same.",
        ),
      ),
      facts(fact(t("Change"), v.change), fact(t("Time"), v.time)),
      ...(v.link ? [action(t, t("Review recovery"), v.link)] : []),
      warning(
        t("Weren’t expecting this?"),
        v.link
          ? t(
              "Somebody with access to the deployment changed it. Tell an owner and AgentForge platform security right away.",
            )
          : t(
              "Tell an owner of AgentForge, or whoever runs it, right away. You may not hear of the next recovery.",
            ),
      ),
    ],
    reason: v.link
      ? t("You get this email because you have an AgentForge staff account.")
      : t("You get this email because AgentForge had named you as a contact for recoveries."),
  })),
  "staff.recovery": define<"outcome" | "reason" | "effective_at", "link">((v, t) => ({
    heading: t("A recovery was requested"),
    blocks: [
      { type: "status", tone: "pending", label: t("Waiting period") },
      text(
        t(
          "Somebody with the recovery key asked to restore AgentForge platform administration. It takes effect at the time below unless it is stopped before.",
        ),
      ),
      facts(
        fact(t("Outcome"), v.outcome),
        fact(t("Reason"), v.reason),
        fact(t("Takes effect"), v.effective_at),
      ),
      ...(v.link ? [action(t, t("Review recovery"), v.link)] : []),
      warning(
        t("Weren’t expecting this?"),
        v.link
          ? t("Ask an owner to cancel it, and tell AgentForge platform security right away.")
          : t(
              "Tell an owner of AgentForge, or whoever runs it, right away. They can stop it until it is completed.",
            ),
      ),
    ],
    reason: v.link
      ? t("You get this email because you have an AgentForge staff account.")
      : t("You get this email because AgentForge named you as a contact for recoveries."),
  })),
  "member.security_intervention": define<
    "organization" | "person" | "intervention" | "reference" | "time"
  >(({ organization, person, intervention, reference, time }, t) => ({
    heading: t("We acted to protect the account of a member"),
    blocks: [
      facts(
        fact(t("Member"), person),
        fact(t("What we did"), intervention),
        fact(t("Time"), time),
        fact(t("Reference"), reference),
      ),
      text(
        t("The audit trail of {organization} has the same entry with the reason.", {
          organization,
        }),
      ),
    ],
    reason: t(
      "You get this email because you are responsible for the security of {organization} on AgentForge.",
      { organization },
    ),
  })),
  "account.security_intervention": define<"intervention" | "next_step" | "reference" | "time">(
    ({ intervention, next_step, reference, time }, t, audience) => ({
      heading: t("We acted to protect your account"),
      blocks: [
        facts(
          fact(t("What we did"), intervention),
          fact(t("Time"), time),
          fact(t("Reference"), reference),
        ),
        calm(t("What to do next"), next_step),
      ],
      reason: mine(t, audience),
    }),
  ),
};
