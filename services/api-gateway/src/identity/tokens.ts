// Checks what the identity provider signed. A token proves who is calling and how they signed in.
// It never says what they may do, so claims about roles or organizations are not even read.
import { jwtVerify, type JWTPayload, type JWTVerifyOptions } from "jose";
import { Problem } from "../common/errors/problem";
import { unseen } from "../common/text";
import type { KeySet } from "./keys";
import type { Realm } from "./realm";
const algorithms = ["RS256", "PS256", "ES256"];
const skew = 60;
const longest = 8192;
const logoutEvent = "http://schemas.openid.net/event/backchannel-logout";
export interface Claims {
  readonly subject: string;
  readonly client: string;
  // Only a person's token has one: the session at the provider.
  readonly sid: string | undefined;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly authTime: number | undefined;
  readonly mfaAt: number | undefined;
  readonly acr: string | undefined;
  readonly amr: readonly string[];
  readonly email: string | undefined;
  readonly emailVerified: boolean;
  readonly name: string | undefined;
}
export interface Logout {
  readonly sid: string | undefined;
  readonly subject: string | undefined;
  readonly issuedAt: number;
}
const refused = () => new Problem("auth.unauthenticated");
const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
const seconds = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
const hidden = new RegExp("[" + unseen + "\\s]+", "g");
// Names are shown to other people, so characters that nobody sees do not survive.
function display(value: unknown) {
  const s = text(value, 2000)?.replace(hidden, " ").trim();
  return s ? [...s].slice(0, 200).join("") : undefined;
}
const second = new Set(["otp", "hwk", "swk", "mfa"]);
export class Tokens {
  constructor(
    private readonly realm: Pick<Realm, "issuer" | "audience" | "webClient" | "resistant">,
    private readonly keys: Pick<KeySet, "find">,
    private readonly now: () => number = Date.now,
  ) {}
  // An access token for this API. It must say that it is one: an ID token or a logout token of the
  // same issuer is signed with the same keys.
  async access(token: string): Promise<Claims> {
    const { payload, header } = await this.verify(token, this.realm.audience);
    const { typ } = payload;
    // RFC 9068 marks an access token in the header, Keycloak in the payload.
    const marked = typ === undefined && /^(application\/)?at\+jwt$/i.test(header.typ ?? "");
    if (typ !== "Bearer" && !marked) throw refused();
    if (payload.nonce !== undefined || payload.events !== undefined) throw refused();
    return this.claims(payload);
  }
  // The ID token of a sign-in this process started.
  async identity(token: string, nonce: string): Promise<Claims> {
    const { payload } = await this.verify(token, this.realm.webClient);
    if (payload.nonce !== nonce || payload.events !== undefined) throw refused();
    if (payload.typ !== undefined && payload.typ !== "ID") throw refused();
    return this.claims(payload);
  }
  // OpenID Connect Back-Channel Logout 1.0, section 2.6.
  async logout(token: string): Promise<Logout> {
    const { payload, header } = await this.verify(token, this.realm.webClient);
    const events = payload.events as Record<string, unknown> | undefined;
    const sid = text(payload.sid, 255),
      subject = text(payload.sub, 255);
    if (
      header.typ?.toLowerCase() !== "logout+jwt" ||
      typeof events?.[logoutEvent] !== "object" ||
      payload.nonce !== undefined ||
      !text(payload.jti, 255) ||
      (!sid && !subject)
    )
      throw refused();
    return { sid, subject, issuedAt: payload.iat! };
  }
  private async verify(token: string, audience: string) {
    if (token.length > longest) throw refused();
    const options: JWTVerifyOptions = {
      issuer: this.realm.issuer,
      audience,
      algorithms,
      clockTolerance: skew,
      currentDate: new Date(this.now()),
      requiredClaims: ["exp", "iat"],
    };
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.keys.find, options);
      if (payload.iat! > this.now() / 1000 + skew) throw refused();
      return { payload: payload as JWTPayload & Record<string, unknown>, header: protectedHeader };
    } catch (e) {
      // Why a token was refused is of no use to its bearer.
      throw e instanceof Problem ? e : refused();
    }
  }
  // The highest level counts only with a method that the list of this realm names. Everything else
  // is an ordinary second factor.
  private graded(amr: readonly string[]) {
    const { resistant } = this.realm;
    if (!resistant) return "phr";
    return resistant.acr.includes("phr") && amr.some((m) => resistant.amr.includes(m))
      ? "phr"
      : "mfa";
  }
  private claims(p: JWTPayload & Record<string, unknown>): Claims {
    const subject = text(p.sub, 255),
      client = text(p.azp, 255) ?? text(p.client_id, 255);
    if (!subject || !client || (p.client_id !== undefined && p.client_id !== client))
      throw refused();
    const authTime = seconds(p.auth_time),
      said = text(p.acr, 32);
    const amr = Array.isArray(p.amr) ? p.amr.filter((m): m is string => typeof m === "string") : [];
    const strong = said === "mfa" || said === "phr" || amr.some((m) => second.has(m));
    const acr = said === "phr" ? this.graded(amr) : said;
    const email = text(p.email, 254);
    return {
      subject,
      client,
      sid: text(p.sid, 255),
      issuedAt: p.iat!,
      expiresAt: p.exp!,
      authTime,
      // The provider asks for every method again when it moves auth_time, so one time covers all.
      mfaAt: strong ? authTime : undefined,
      acr,
      amr,
      email: email?.includes("@") ? email : undefined,
      emailVerified: p.email_verified === true && !!email,
      name: display(p.name),
    };
  }
}
