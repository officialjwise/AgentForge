// Writes the email themes of the identity provider. Keycloak sends the messages that belong to
// signing in, so it needs them as FreeMarker templates and message files. They are generated from
// the same templates and the same renderer as every other message: nothing is designed twice.
//
// Each value becomes a placeholder while the message is rendered, and the placeholder becomes the
// FreeMarker expression afterwards. FreeMarker escapes what it prints for HTML by itself.
import { entry } from "./catalogue.ts";
import type { Audience, Block, Document } from "./document.ts";
import type { Translate } from "./format.ts";
import { html } from "./html.ts";
import { assemble, drawn } from "./render.ts";
import { text } from "./text.ts";

interface Source {
  // The FreeMarker condition for this message. The last source of a file has none.
  readonly when?: string;
  readonly key: string;
  readonly values: Readonly<Record<string, string>>;
}
interface File {
  readonly name: string;
  // The message key Keycloak looks up for the subject.
  readonly subject: string;
  readonly audiences: readonly Audience[];
  readonly setup?: string;
  readonly sources: readonly Source[];
}
const both: readonly Audience[] = ["customer", "staff"];
const customer: readonly Audience[] = ["customer"];
const staff: readonly Audience[] = ["staff"];
// A value written as =expression is FreeMarker; anything else is a fixed value.
const link = { link: "=link", link_expiry: "=linkExpirationFormatter(linkExpiration)" };
// Times are in UTC and say so: the identity provider does not know the reader's time zone.
const event = { time: "=time", ip_address: '=(event.ipAddress)!"-"' };
const required =
  '<#assign steps><#list requiredActions![] as step>${msg("requiredAction." + step)}<#sep>, </#sep></#list></#assign>';
const moment = '<#assign time = event.date?string("d MMMM yyyy, HH:mm") + " UTC">';
const credential = moment + '\n<#assign kind = (event.getDetail("credential_type"))!"">';
const provider =
  moment +
  '\n<#assign alias = (event.getDetail("identity_provider"))!"">' +
  '\n<#assign provider = ({"google": "Google", "github": "GitHub"}[alias])!alias>';
const files: readonly File[] = [
  {
    name: "email-verification",
    subject: "emailVerificationSubject",
    audiences: both,
    sources: [{ key: "account.verify_email", values: link }],
  },
  {
    name: "password-reset",
    subject: "passwordResetSubject",
    audiences: customer,
    sources: [{ key: "account.password_reset", values: link }],
  },
  {
    name: "email-update-confirmation",
    subject: "emailUpdateConfirmationSubject",
    audiences: customer,
    sources: [{ key: "account.email_change", values: link }],
  },
  {
    name: "executeActions",
    subject: "executeActionsSubject",
    audiences: customer,
    setup: required,
    sources: [{ key: "account.recovery", values: { ...link, required_steps: "=steps" } }],
  },
  {
    name: "executeActions",
    subject: "executeActionsSubject",
    audiences: staff,
    setup: required,
    sources: [{ key: "staff.invitation", values: { ...link, required_steps: "=steps" } }],
  },
  {
    name: "identity-provider-link",
    subject: "identityProviderLinkSubject",
    audiences: customer,
    sources: [
      {
        key: "account.provider_link",
        values: { ...link, provider: "=identityProviderDisplayName" },
      },
    ],
  },
  {
    name: "event-update_credential",
    subject: "eventUpdateCredentialSubject",
    audiences: both,
    setup: credential,
    sources: [
      { when: 'kind == "password"', key: "account.password_changed", values: event },
      {
        when: 'kind == "otp"',
        key: "account.mfa_enabled",
        values: { ...event, method: "authenticator_app" },
      },
      {
        when: 'kind?starts_with("webauthn")',
        key: "account.mfa_enabled",
        values: { ...event, method: "passkey" },
      },
      { when: 'kind == "recovery-authn-codes"', key: "account.recovery_codes", values: event },
      { key: "account.mfa_enabled", values: { ...event, method: "other" } },
    ],
  },
  {
    name: "event-remove_credential",
    subject: "eventRemoveCredentialSubject",
    audiences: both,
    setup: credential,
    sources: [
      {
        when: 'kind == "otp"',
        key: "account.mfa_disabled",
        values: { ...event, method: "authenticator_app" },
      },
      {
        when: 'kind?starts_with("webauthn")',
        key: "account.mfa_disabled",
        values: { ...event, method: "passkey" },
      },
      { key: "account.mfa_disabled", values: { ...event, method: "other" } },
    ],
  },
  {
    name: "event-user_disabled_by_temporary_lockout",
    subject: "eventUserDisabledByTemporaryLockoutSubject",
    audiences: both,
    setup: moment,
    sources: [{ key: "account.locked", values: event }],
  },
  {
    name: "event-federated_identity_link",
    subject: "eventFederatedIdentityLinkSubject",
    audiences: customer,
    setup: provider,
    sources: [{ key: "account.provider_linked", values: { ...event, provider: "=provider" } }],
  },
  {
    name: "event-remove_federated_identity",
    subject: "eventRemoveFederatedIdentitySubject",
    audiences: customer,
    setup: provider,
    sources: [{ key: "account.provider_unlinked", values: { ...event, provider: "=provider" } }],
  },
];
// Keycloak's names for the steps an administrator can ask for, in the words of the sign-in pages.
const steps = {
  UPDATE_PASSWORD: "Choose a new password",
  UPDATE_PROFILE: "Check your name and address",
  UPDATE_EMAIL: "Change your email address",
  VERIFY_EMAIL: "Verify your email address",
  CONFIGURE_TOTP: "Set up an authenticator app",
  CONFIGURE_RECOVERY_AUTHN_CODES: "Create recovery codes",
  "webauthn-register": "Add a passkey",
  "webauthn-register-passwordless": "Add a passkey",
};
export const senders = new Map(
  files.flatMap((f) => f.sources.map((s) => [s.key, f.name] as const)),
);
const generated = "Generated by packages/email. Do not edit: run pnpm mail:themes";

class Theme {
  readonly messages = new Map<string, string>();
  private readonly expressions: string[] = [];
  private readonly keys = new Map<string, string>();
  // The placeholder uses private-use characters, which no text of ours contains.
  private hold(expression: string) {
    return "\ue000" + (this.expressions.push(expression) - 1) + "\ue001";
  }
  private value(source: string) {
    return source.startsWith("=") ? this.hold("${" + source.slice(1) + "}") : source;
  }
  // A sentence becomes an entry of the message file, with numbered values as Java expects them.
  private pattern(sentence: string, names: string[] = []) {
    if (/'|\{(?![a-z_]+\})/.test(sentence)) throw Error("Not usable as a message: " + sentence);
    return sentence.replace(/\{([a-z_]+)\}/g, (_, name: string) => {
      if (!names.includes(name)) names.push(name);
      return "{" + names.indexOf(name) + "}";
    });
  }
  private readonly t: Translate = (sentence, values = {}) => {
    const names: string[] = [];
    const pattern = this.pattern(sentence, names);
    let key = this.keys.get(sentence);
    if (!key) {
      const stem =
        "af." +
        sentence
          .toLowerCase()
          .replace(/\{[a-z_]+\}/g, " ")
          .replace(/[^a-z0-9]+/g, " ")
          .trim()
          .split(" ")
          .slice(0, 7)
          .join("-");
      key = stem;
      for (let n = 2; this.messages.has(key); n++) key = stem + "-" + n;
      this.keys.set(sentence, key);
      this.messages.set(key, pattern);
    }
    const args = names.map((name) => {
      const held = /^\ue000(\d+)\ue001$/.exec(values[name] ?? "");
      const expression = held && this.expressions[Number(held[1])];
      const inner = expression && /^\$\{(.*)\}$/s.exec(expression)?.[1];
      if (!inner) throw Error("Only a value of Keycloak can be part of a sentence: " + name);
      return ", " + inner;
    });
    return this.hold("${msg(" + JSON.stringify(key) + args.join("") + ")}");
  };
  // Whoever registers an address types the first name, and the address need not be theirs. What is
  // not plainly a name is left out, so no message carries a stranger's sentence or address.
  private readonly greeting = () => {
    const first = this.hold("${user.firstName}");
    const [known, unknown] = [this.t("Hi {name},", { name: first }), this.t("Hi,")].map((v) =>
      this.resolve(v),
    );
    const named = String.raw`(user.firstName!"")?matches("[\\p{L}\\p{M}'’ -]{1,40}")`;
    return this.hold(`<#if ${named}>${known}<#else>${unknown}</#if>`);
  };
  private resolve(value: string): string {
    return value.replace(/\ue000(\d+)\ue001/g, (_, i: string) => this.expressions[Number(i)]!);
  }
  private document({ key, values }: Source, audience: Audience): Document {
    const e = entry(key);
    for (const { name, required } of e.variables)
      if (required && !(name in values)) throw Error(key + ": Keycloak does not provide " + name);
    const words = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, this.value(v)]));
    const d = assemble(e, words, this.t, this.greeting(), {}, audience);
    return {
      ...d,
      language: this.hold("${locale.language}"),
      environment: this.hold('${(properties.afEnvironment)!""}'),
      // The addresses Keycloak makes are far too long to read.
      blocks: d.blocks.map((b): Block => {
        if (b.type !== "button") return b;
        const { hint: _, ...rest } = b;
        return rest;
      }),
    };
  }
  file({ name, setup, sources, subject }: File, audience: Audience) {
    const subjects = new Set(sources.map((s) => entry(s.key).subject));
    if (subjects.size !== 1) throw Error(name + ": Keycloak has one subject for all its cases");
    this.messages.set(subject, this.pattern([...subjects][0]!));
    const head = (format: string) =>
      `<#ftl output_format="${format}">\n<#-- ${generated} -->\n<#setting time_zone="UTC">\n` +
      (setup ? setup + "\n" : "");
    const branches = (write: (d: Document) => string) =>
      sources
        .map((s, i) => {
          const body = this.resolve(write(this.document(s, audience)));
          if (sources.length === 1) return body;
          return (s.when ? `<#${i ? "elseif" : "if"} ${s.when}>` : "<#else>") + "\n" + body;
        })
        .join("") + (sources.length > 1 ? "</#if>\n" : "");
    return {
      html:
        head("HTML") +
        branches((d) =>
          html(d, drawn).replace('dir="ltr"', `dir="\${(ltr!true)?then('ltr','rtl')}"`),
        ),
      text: head("plainText") + branches(text),
    };
  }
}
// Every file of one theme, by its path below the theme's email directory.
export function theme(audience: Audience): ReadonlyMap<string, string> {
  const t = new Theme();
  const out = new Map<string, string>();
  for (const [step, words] of Object.entries(steps))
    t.messages.set("requiredAction." + step, words);
  for (const f of files.filter((f) => f.audiences.includes(audience))) {
    const { html: page, text: plain } = t.file(f, audience);
    out.set(`html/${f.name}.ftl`, page);
    out.set(`text/${f.name}.ftl`, plain);
  }
  const pages = [...out.values()].join("\n");
  out.set(
    "messages/messages_en.properties",
    `# ${generated}\n` +
      [...t.messages]
        // A sentence that was left out of every page needs no entry.
        .filter(([key]) => !key.startsWith("af.") || pages.includes(JSON.stringify(key)))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, value]) => key + "=" + value + "\n")
        .join(""),
  );
  out.set(
    "theme.properties",
    `# ${generated}
# Messages that are not replaced here keep the text shipped with Keycloak.
parent=base
locales=en

# Shown in every message when set. Leave it empty in production.
afEnvironment=\${env.AGENTFORGE_ENVIRONMENT_LABEL:}
`,
  );
  return out;
}
