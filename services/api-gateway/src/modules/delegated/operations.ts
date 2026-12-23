// What a member of the platform's staff can read of one customer with a ticket. It is a contract of its
// own, apart from the customers' and the administration's: nothing here changes anything, and there is
// no address for a case, evidence, a member list, a secret or an audit trail.
import type { Operation } from "../../api/operation";
import {
  id,
  integer,
  list,
  named,
  note,
  nullable,
  oneOf,
  page,
  record,
  slug,
  text,
  time,
} from "../../api/schema";
import { resources } from "../../common/support";
import { limits } from "../../config/config";
const reads = {
  method: "GET",
  tag: "Support access",
  access: "ticket",
  status: 200,
} as const;
const project = {
  id: id("prj"),
  slug,
  name: text(limits.name),
  description: note(2000),
  visibility: oneOf("organization", "private"),
  status: oneOf("active", "archived"),
  created_at: time,
  updated_at: time,
} as const;
export const getDelegatedAccess = {
  ...reads,
  id: "getDelegatedAccess",
  path: "/support/v1/access",
  summary: "What this ticket opens",
  description: "And until when. Every request with a ticket stands in the customer's audit trail.",
  response: named(
    "DelegatedAccess",
    record({
      id: id("sup"),
      kind: oneOf("consent", "emergency"),
      organization: record({ id: id("org"), name: text(200), slug }),
      // Null: the whole organization. Otherwise this project and nothing else.
      project_id: nullable(id("prj")),
      // Emergency access opens one kind of content. Every other address is out_of_scope then.
      resource: nullable(oneOf(...resources)),
      purpose: text(500),
      // When the ticket ends.
      expires_at: time,
    }),
  ),
} as const satisfies Operation;
export const getDelegatedOrganization = {
  ...reads,
  id: "getDelegatedOrganization",
  path: "/support/v1/organization",
  summary: "Read the organization and its settings",
  description:
    "Refused as approval.invalid with reason out_of_scope if the access is for one project.",
  response: named(
    "DelegatedOrganization",
    record({
      id: id("org"),
      name: text(200),
      slug,
      governance: oneOf("personal", "managed"),
      created_at: time,
      updated_at: time,
      settings: list(
        record({
          key: text(80),
          // As it counts now.
          value: { type: ["integer", "string"], maxLength: 40 },
          source: oneOf("default", "organization"),
        }),
        40,
      ),
    }),
  ),
} as const satisfies Operation;
export const listDelegatedTeams = {
  ...reads,
  id: "listDelegatedTeams",
  path: "/support/v1/teams",
  summary: "List the teams of the organization",
  description:
    "Without their members. Refused as approval.invalid with reason out_of_scope if the access is for one project.",
  paged: true,
  response: page(
    "DelegatedTeamPage",
    named(
      "DelegatedTeam",
      record({
        id: id("team"),
        name: text(100),
        description: note(500),
        member_count: integer(0, 1000000),
        created_at: time,
      }),
    ),
  ),
} as const satisfies Operation;
export const listDelegatedProjects = {
  ...reads,
  id: "listDelegatedProjects",
  path: "/support/v1/projects",
  summary: "List the projects that the access covers",
  paged: true,
  response: page("DelegatedProjectPage", named("DelegatedProject", record(project))),
} as const satisfies Operation;
export const getDelegatedProject = {
  ...reads,
  id: "getDelegatedProject",
  path: "/support/v1/projects/{project_id}",
  summary: "Read one project and its environments",
  description:
    "With an access for one project every other ID is out_of_scope, whether such a project exists or not.",
  params: { project_id: id("prj") },
  response: named(
    "DelegatedProjectDetail",
    record({
      ...project,
      environments: list(
        record({
          id: id("env"),
          name: text(100),
          class: oneOf("development", "test", "staging", "production"),
          created_at: time,
          updated_at: time,
        }),
        limits.environments,
      ),
    }),
  ),
} as const satisfies Operation;
export const delegatedOperations = [
  getDelegatedAccess,
  getDelegatedOrganization,
  listDelegatedTeams,
  listDelegatedProjects,
  getDelegatedProject,
] as const;
