// What the administration and the customer API have to say in the same way about support access.
import type { FastifyRequest } from "fastify";
import { sha256 } from "./crypto";
import { external } from "./ids";
// The kinds of content that support can read at all. A consent opens all of them within its scope, an
// emergency access opens one.
export const resources = ["organization", "teams", "projects"] as const;
export type Resource = (typeof resources)[number];
const alone: Readonly<Record<Resource, string>> = {
  organization: "The organization and its settings",
  teams: "The teams of the organization",
  projects: "The projects of the organization",
};
// In words, for a message. The name of a project is the customer's content, so its ID stands here.
export const scopeText = (project: string | null, resource: Resource | null = null) => {
  if (project) return "The project " + external("prj", project);
  return resource ? alone[resource] : "The organization, its teams and projects";
};
export interface Term<S extends string> {
  readonly state: S;
  readonly lapses_at: Date;
  readonly expires_at: Date | null;
}
// Time ends a request and an access without anybody writing it down.
export const standing = <S extends string>(g: Term<S>, now: Date) =>
  g.state === "requested" && g.lapses_at <= now
    ? ("lapsed" as const)
    : g.state === "active" && g.expires_at! <= now
      ? ("expired" as const)
      : g.state;
// The ticket of a request, as the database knows it. Only the addresses under /support/v1 accept one,
// and they accept nothing else.
export function ticketOf(req: FastifyRequest) {
  const [, ticket] = /^Bearer (afs_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "") ?? [];
  return ticket === undefined ? undefined : sha256(ticket);
}
