import type { components } from "@agentforge/sdk-typescript";
import { UNSAFE_TEXT } from "@/lib/text-rules";
import { page, type Page } from "./account";
import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";
import { listMembers, type Member } from "./members";

/**
 * An organization's teams (docs/api/customer-web-integration.md, "People"). A team groups members
 * and gives no rights of its own; the members keep their roles when it is deleted.
 */

export type Team = components["schemas"]["Team"];
export type TeamMember = components["schemas"]["TeamMember"];

export const TEAM_NAME_MAX = 100;
export const TEAM_DESCRIPTION_MAX = 500;

export async function listTeams(
  client: ApiClient,
  orgId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<Team>>> {
  const query = cursor ? { cursor } : {};
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/teams", { params: { path: { org_id: orgId }, query } }),
    ),
  );
}

export function getTeam(
  client: ApiClient,
  orgId: string,
  teamId: string,
): Promise<ApiResult<Team>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/teams/{team_id}", {
      params: { path: { org_id: orgId, team_id: teamId } },
    }),
  );
}

/** Creates a team. `key` is the `Idempotency-Key` of this one team, kept for the same body. */
export function createTeam(
  client: ApiClient,
  orgId: string,
  body: { name: string; description?: string },
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Team>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/teams", {
      params: { path: { org_id: orgId }, header: { "Idempotency-Key": key } },
      body,
    }),
  );
}

export async function listTeamMembers(
  client: ApiClient,
  orgId: string,
  teamId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<TeamMember>>> {
  const query = cursor ? { cursor } : {};
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/teams/{team_id}/members", {
        params: { path: { org_id: orgId, team_id: teamId }, query },
      }),
    ),
  );
}

/** Adds a member to a team. Repeating it changes nothing (PUT, 204). */
export function addTeamMember(
  client: ApiClient,
  orgId: string,
  teamId: string,
  userId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.PUT("/api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}", {
      params: { path: { org_id: orgId, team_id: teamId, user_id: userId } },
    }),
  );
}

export function removeTeamMember(
  client: ApiClient,
  orgId: string,
  teamId: string,
  userId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/teams/{team_id}/members/{user_id}", {
      params: { path: { org_id: orgId, team_id: teamId, user_id: userId } },
    }),
  );
}

/** How many pages of members the add-a-member list reads at most: 5 × 100 people. */
export const CANDIDATE_PAGES = 5;

/**
 * The organization's members, for choosing whom to add, read in pages of 100 up to
 * `CANDIDATE_PAGES`. `complete` is false when there were more.
 */
export async function readCandidates(
  client: ApiClient,
  orgId: string,
): Promise<ApiResult<{ members: Member[]; complete: boolean }>> {
  const members: Member[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < CANDIDATE_PAGES; n++) {
    const result = await listMembers(client, orgId, { cursor, limit: 100 });
    if (!result.ok) return result;
    members.push(...result.data.data);
    cursor = result.data.nextCursor;
    if (!cursor) return { ok: true, data: { members, complete: true }, response: result.response };
    if (n === CANDIDATE_PAGES - 1)
      return { ok: true, data: { members, complete: false }, response: result.response };
  }
  throw new Error("unreachable");
}

export interface TeamDraft {
  name: string;
  description: string;
}
export type TeamErrors = Partial<Record<keyof TeamDraft, string>>;

/** The contract's rules for a new team, checked before sending. The API still decides. */
export function validateTeam(draft: TeamDraft): TeamErrors {
  const errors: TeamErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Enter a name.";
  else if (UNSAFE_TEXT.test(name)) errors.name = "Remove line breaks and control characters.";
  else if (name.length > TEAM_NAME_MAX)
    errors.name = `This can be at most ${TEAM_NAME_MAX} characters.`;
  const description = draft.description.trim();
  if (UNSAFE_TEXT.test(description.replace(/\n/g, "")))
    errors.description = "Remove control characters. Line breaks are fine.";
  else if (description.length > TEAM_DESCRIPTION_MAX)
    errors.description = `This can be at most ${TEAM_DESCRIPTION_MAX} characters.`;
  return errors;
}

/** The body as sent: trimmed, and without an empty description. */
export function teamBody(draft: TeamDraft): { name: string; description?: string } {
  const description = draft.description.trim();
  return { name: draft.name.trim(), ...(description ? { description } : {}) };
}
