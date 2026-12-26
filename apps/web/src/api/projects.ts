import type { components } from "@agentforge/sdk-typescript";
import { page, type Page } from "./account";
import { UNSAFE_TEXT } from "@/lib/text-rules";
import { call, newIdempotencyKey, type ApiClient, type ApiResult } from "./client";

/**
 * An organization's projects (docs/api/customer-web-integration.md, "Workspace"). What a person may
 * do with a project comes from the project's own `permissions`. A private project somebody may not
 * see is missing from the list and a 404 when read, the same as one that does not exist.
 */

export type Project = components["schemas"]["Project"];
export type ProjectStatus = Project["status"];
export type ProjectVisibility = Project["visibility"];

export interface ProjectFilter {
  q?: string;
  status?: ProjectStatus | null;
  cursor?: string | null;
  limit?: number;
}

/** The longest search the contract takes. */
export const PROJECT_QUERY_MAX = 100;
/** Characters the contract refuses in a search, the same as in a name; they are left out. */
const QUERY_UNSAFE = new RegExp(UNSAFE_TEXT.source, "g");

/** The query as sent: a blank search and an absent status are left out. */
export function projectQuery(filter: ProjectFilter = {}) {
  const q = filter.q?.replace(QUERY_UNSAFE, "").trim().slice(0, PROJECT_QUERY_MAX).trim();
  return {
    ...(q ? { q } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.cursor ? { cursor: filter.cursor } : {}),
    ...(filter.limit ? { limit: filter.limit } : {}),
  };
}

export async function listProjects(
  client: ApiClient,
  orgId: string,
  filter: ProjectFilter = {},
): Promise<ApiResult<Page<Project>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/projects", {
        params: { path: { org_id: orgId }, query: projectQuery(filter) },
      }),
    ),
  );
}

/** How many pages are read at most to find a project by its address, and how long each is. */
export const PROJECT_LOOKUP_PAGES = 5;
export const PROJECT_LOOKUP_PAGE_SIZE = 100;

/** What a search for a project's address found. */
export interface ProjectLookup {
  /** The project at the address, or null when none was found. */
  project: Project | null;
  /**
   * Whether every matching project was read. False when paging stopped at `PROJECT_LOOKUP_PAGES`
   * with more to read, so a null project then means "not among those read", not "none".
   */
  complete: boolean;
}

/**
 * The project at this address, if the person may see it. The API has no read by address, so this
 * searches for it (`q` matches names and addresses) and keeps only an exact address. Paging stops
 * at `PROJECT_LOOKUP_PAGES`.
 */
export async function findProject(
  client: ApiClient,
  orgId: string,
  slug: string,
): Promise<ApiResult<ProjectLookup>> {
  let cursor: string | null = null;
  for (let pageNo = 1; ; pageNo++) {
    const result = await listProjects(client, orgId, {
      q: slug,
      cursor,
      limit: PROJECT_LOOKUP_PAGE_SIZE,
    });
    if (!result.ok) return result;
    const found = result.data.data.find((p) => p.slug === slug) ?? null;
    cursor = result.data.nextCursor;
    if (found || !cursor || pageNo === PROJECT_LOOKUP_PAGES)
      return {
        ok: true,
        data: { project: found, complete: found !== null || !cursor },
        response: result.response,
      };
  }
}

export function getProject(
  client: ApiClient,
  orgId: string,
  projectId: string,
): Promise<ApiResult<Project>> {
  return call(client, () =>
    client.GET("/api/v1/orgs/{org_id}/projects/{project_id}", {
      params: { path: { org_id: orgId, project_id: projectId } },
    }),
  );
}

export interface NewProject {
  name: string;
  slug: string;
  description?: string;
  visibility: ProjectVisibility;
}

/** Creates a project. `key` is the `Idempotency-Key` of this one project, kept for the same body. */
export function createProject(
  client: ApiClient,
  orgId: string,
  body: NewProject,
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Project>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/projects", {
      params: { path: { org_id: orgId }, header: { "Idempotency-Key": key } },
      body,
    }),
  );
}

export type ProjectChange = Partial<Pick<Project, "name" | "slug" | "description" | "visibility">>;

/** Changes a project against the revision it was read at (`If-Match`); a newer one answers 412. */
export function updateProject(
  client: ApiClient,
  orgId: string,
  project: Pick<Project, "id" | "revision">,
  change: ProjectChange,
): Promise<ApiResult<Project>> {
  return call(client, () =>
    client.PATCH("/api/v1/orgs/{org_id}/projects/{project_id}", {
      params: {
        path: { org_id: orgId, project_id: project.id },
        header: { "If-Match": `"${project.revision}"` },
      },
      body: change,
    }),
  );
}

/** Archives or restores a project. `key` is the `Idempotency-Key` of this one step. */
export function setProjectArchived(
  client: ApiClient,
  orgId: string,
  projectId: string,
  archived: boolean,
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Project>> {
  const params = {
    path: { org_id: orgId, project_id: projectId },
    header: { "Idempotency-Key": key },
  };
  return call(client, () =>
    archived
      ? client.POST("/api/v1/orgs/{org_id}/projects/{project_id}/archive", { params })
      : client.POST("/api/v1/orgs/{org_id}/projects/{project_id}/restore", { params }),
  );
}

/* Project access ---------------------------------------------------------------------------- */

export type ProjectMember = components["schemas"]["ProjectMember"];
export type ProjectRole = ProjectMember["role"];

export async function listProjectMembers(
  client: ApiClient,
  orgId: string,
  projectId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<ProjectMember>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/projects/{project_id}/members", {
        params: {
          path: { org_id: orgId, project_id: projectId },
          query: { limit: 100, ...(cursor ? { cursor } : {}) },
        },
      }),
    ),
  );
}

/** Gives a person a role in the project, or changes it. A PUT: sending it again changes nothing. */
export function setProjectMember(
  client: ApiClient,
  orgId: string,
  projectId: string,
  userId: string,
  role: ProjectRole,
): Promise<ApiResult<ProjectMember>> {
  return call(client, () =>
    client.PUT("/api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}", {
      params: { path: { org_id: orgId, project_id: projectId, user_id: userId } },
      body: { role },
    }),
  );
}

export function removeProjectMember(
  client: ApiClient,
  orgId: string,
  projectId: string,
  userId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/projects/{project_id}/members/{user_id}", {
      params: { path: { org_id: orgId, project_id: projectId, user_id: userId } },
    }),
  );
}

/* Environments ------------------------------------------------------------------------------ */

export type Environment = components["schemas"]["Environment"];
export type EnvironmentClass = Environment["class"];

export async function listEnvironments(
  client: ApiClient,
  orgId: string,
  projectId: string,
  cursor: string | null = null,
): Promise<ApiResult<Page<Environment>>> {
  return page(
    await call(client, () =>
      client.GET("/api/v1/orgs/{org_id}/projects/{project_id}/environments", {
        params: {
          path: { org_id: orgId, project_id: projectId },
          query: { limit: 100, ...(cursor ? { cursor } : {}) },
        },
      }),
    ),
  );
}

/** Creates an environment. `key` is the `Idempotency-Key` of this one environment. */
export function createEnvironment(
  client: ApiClient,
  orgId: string,
  projectId: string,
  body: { name: string; class: EnvironmentClass },
  key: string = newIdempotencyKey(),
): Promise<ApiResult<Environment>> {
  return call(client, () =>
    client.POST("/api/v1/orgs/{org_id}/projects/{project_id}/environments", {
      params: {
        path: { org_id: orgId, project_id: projectId },
        header: { "Idempotency-Key": key },
      },
      body,
    }),
  );
}

/** Renames an environment against the revision it was read at; a newer one answers 412. */
export function renameEnvironment(
  client: ApiClient,
  orgId: string,
  projectId: string,
  environment: Pick<Environment, "id" | "revision">,
  name: string,
): Promise<ApiResult<Environment>> {
  return call(client, () =>
    client.PATCH("/api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}", {
      params: {
        path: { org_id: orgId, project_id: projectId, environment_id: environment.id },
        header: { "If-Match": `"${environment.revision}"` },
      },
      body: { name },
    }),
  );
}

export function deleteEnvironment(
  client: ApiClient,
  orgId: string,
  projectId: string,
  environmentId: string,
): Promise<ApiResult<unknown>> {
  return call(client, () =>
    client.DELETE("/api/v1/orgs/{org_id}/projects/{project_id}/environments/{environment_id}", {
      params: { path: { org_id: orgId, project_id: projectId, environment_id: environmentId } },
    }),
  );
}
