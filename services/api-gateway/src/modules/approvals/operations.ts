import type { Operation } from "../../api/operation";
import {
  body,
  flag,
  hash,
  id,
  integer,
  list,
  named,
  nullable,
  oneOf,
  page,
  person,
  record,
  text,
  time,
} from "../../api/schema";
import { standings } from "../../authz/access";
import { suffix } from "../../common/ids";
const steps = "Steps of the runtime",
  approvals = "Approvals";
const org = { org_id: id("org") } as const;
const anything = { type: "object", additionalProperties: true } as const;
const run = id("run"),
  attempt = id("att");
const about = {
  // What the step is about, as the program that carries it out names it.
  resource: body({
    type: oneOf("workspace", "project", "backend"),
    id: { type: "string", pattern: "^(wsp|prj|bke)_" + suffix + "$", maxLength: 40 },
  }),
  // The hash that the runtime makes over the content, and the content itself.
  request_hash: hash,
  content: anything,
} as const;
const askedStep = named(
  "AskedStep",
  record({
    id: id("ask"),
    action: oneOf("run.create", "run.resume", "run.settle", "workspace.create", "folder.open"),
    environment_id: nullable(id("env")),
    asked_hash: hash,
    // Whether the caller had just used a second factor.
    mfa_fresh: flag,
    asked_at: time,
    expires_at: time,
  }),
);
const once =
  "The record is good for exactly this step, once, for 5 minutes at most and never longer than the browser session. It says who asked. It does not say that the step is allowed: the rules decide about that when the program asks, and somebody else may have to agree.";
export const askForStep = {
  id: "askForStep",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/projects/{project_id}/asked-steps",
  tag: steps,
  summary: "Ask for one step of the runtime in a project",
  description:
    once +
    " Settling a run needs a second factor from the last minutes. starts belongs to a run that begins or goes on, run_id to one that exists already, and attempt_id to a run that is settled.",
  access: "user",
  action: "step.ask",
  fresh: true,
  status: 200,
  params: { ...org, project_id: id("prj") },
  body: named(
    "AskForStep",
    body(
      {
        action: oneOf("run.create", "run.resume", "run.settle", "workspace.create"),
        ...about,
        // One of the environments of the project. null: none.
        environment_id: nullable(id("env")),
        starts: oneOf("program", "shell", "terminal"),
        run_id: run,
        attempt_id: attempt,
        previous_attempt_id: attempt,
      },
      ["starts", "run_id", "attempt_id", "previous_attempt_id"],
    ),
  ),
  response: askedStep,
  idempotent: true,
  errors: ["resource.conflict", "quota.exceeded"],
} as const satisfies Operation;
export const askForFolder = {
  id: "askForFolder",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/asked-steps",
  tag: steps,
  summary: "Ask to open a folder of a computer to the organization",
  description: once + " It needs a second factor from the last minutes.",
  access: "user",
  action: "step.folder",
  fresh: true,
  status: 200,
  params: org,
  body: named("AskForFolder", body(about)),
  response: askedStep,
  idempotent: true,
  errors: ["quota.exceeded"],
} as const satisfies Operation;
const standing = oneOf(...standings);
const stands =
  "open: it still needs votes. agreed: enough people agreed. refused: one of them said no. withdrawn: whoever asked took it back. ended: its time is over. run_ended: its run is over. outdated: the step or the rules have changed, so the person has to ask again. used: a program got its permission with it. Only the first two can still change.";
const summary = {
  id: id("apr"),
  status: standing,
  action: text(60),
  project_id: nullable(id("prj")),
  // Everybody who counts as having asked. None of them can agree.
  asked_by: list(person),
  // null: what is stored does not fit its own fingerprint, so nothing it says can be relied on.
  expires_at: nullable(time),
} as const;
const approval = named("StepApproval", record(summary));
const choice = oneOf("agree", "refuse", "withdraw");
const details = named(
  "StepApprovalDetails",
  record({
    ...summary,
    run_id: nullable(run),
    attempt_id: nullable(attempt),
    // The fingerprint that a vote names.
    request_hash: hash,
    opened_at: nullable(time),
    // Who can agree, and how many have to.
    terms: nullable(
      record({
        approver_role: list(text(60)),
        approver_count: integer(1, 10),
        require_mfa_fresh: flag,
      }),
    ),
    // deleted: the request is over. unreadable: it cannot be opened or was changed, and nobody can agree.
    content_status: oneOf("available", "deleted", "unreadable"),
    call: nullable(anything),
    content: nullable(anything),
    // Why somebody has to agree, in the words of the rules.
    reasons: list(record({ code: text(200), reason: { type: "string" } })),
    // input_not_shown: the content names only the length and the hash of the input.
    // program_not_recognized: nobody has checked what the program does.
    notes: list(oneOf("input_not_shown", "program_not_recognized")),
    votes: list(
      record({ by: person, choice, reason: nullable({ type: "string" }), voted_at: time }),
    ),
    // What the caller could do now, for showing and hiding controls. Every request is decided on its own.
    you_can: list(choice),
  }),
);
export const listStepApprovals = {
  id: "listStepApprovals",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/approvals",
  tag: approvals,
  summary: "List the requests that the caller asked for or can agree to",
  description:
    stands +
    " A role in a project counts for the requests of that project. What a request is about is not in this list.",
  access: "user",
  action: "approval.list",
  status: 200,
  params: org,
  query: { status: standing },
  paged: true,
  response: page("StepApprovalPage", approval),
} as const satisfies Operation;
const one = { ...org, approval_id: id("apr") } as const;
export const getStepApproval = {
  id: "getStepApproval",
  method: "GET",
  path: "/api/v1/orgs/{org_id}/approvals/{approval_id}",
  tag: approvals,
  summary: "Show what somebody is asked to agree to",
  description:
    stands +
    " Whoever neither asked nor can agree gets the same answer as for a request that does not exist. The content can hold a secret that nobody recognized: show the names of the variables, and a value only when somebody wants to see it. It is deleted when the request ends.",
  access: "user",
  action: "approval.read",
  status: 200,
  params: one,
  response: details,
} as const satisfies Operation;
export const agreeToStep = {
  id: "agreeToStep",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/approvals/{approval_id}/agree",
  tag: approvals,
  summary: "Agree to a step that somebody else asked for",
  description:
    "request_hash is the fingerprint of what the caller was shown. If the request says so, it needs a second factor from the last minutes. The answer does not repeat the content.",
  access: "user",
  action: "approval.agree",
  fresh: true,
  votes: true,
  status: 200,
  params: one,
  body: named("AgreeToStep", body({ request_hash: hash })),
  response: approval,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties"],
} as const satisfies Operation;
export const refuseStep = {
  id: "refuseStep",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/approvals/{approval_id}/refuse",
  tag: approvals,
  summary: "Refuse a step that somebody else asked for",
  description:
    "One refusal ends the request, whoever has agreed before. Somebody who agreed can still refuse until a program gets its permission with it.",
  access: "user",
  action: "approval.refuse",
  votes: true,
  always: true,
  status: 200,
  params: one,
  body: named("RefuseStep", body({ request_hash: hash, reason: text(1000) })),
  response: approval,
  idempotent: true,
  errors: ["resource.conflict", "policy.separation_of_duties"],
} as const satisfies Operation;
export const withdrawApproval = {
  id: "withdrawApproval",
  method: "POST",
  path: "/api/v1/orgs/{org_id}/approvals/{approval_id}/withdraw",
  tag: approvals,
  summary: "Take back a request of one's own",
  access: "user",
  action: "approval.withdraw",
  votes: true,
  always: true,
  status: 200,
  params: one,
  response: approval,
  idempotent: true,
  errors: ["resource.conflict"],
} as const satisfies Operation;
export const approvalOperations = [
  askForStep,
  askForFolder,
  listStepApprovals,
  getStepApproval,
  agreeToStep,
  refuseStep,
  withdrawApproval,
] as const satisfies readonly Operation[];
