// Writes down that a signed-in person asked for one step of the runtime (asked.v1). A program names this record
// when it asks whether the step may happen, and that is the only proof of who wanted it.
import ends from "@agentforge/contracts/policy/ends.v1.json";
import type { EnvironmentClass, RuntimeAction, Way } from "@agentforge/contracts/policy/v1";
import {
  actions,
  asking,
  contentOf,
  prepare,
  Refused,
  type Facts,
} from "@agentforge/policy-engine";
import type { Call } from "../../api/http";
import type { Access, Scope } from "../../authz/access";
import { fresh } from "../../authz/engine";
import { Problem, refuse } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { limits } from "../../config/config";
import type { askForFolder, askForStep } from "./operations";
interface Asked {
  readonly action: RuntimeAction;
  readonly resource: {
    readonly type: "workspace" | "project" | "backend";
    readonly id: string;
  };
  readonly request_hash: string;
  readonly content: unknown;
  readonly environment_id: string | null;
  readonly starts?: Way;
  readonly run_id?: string;
  readonly attempt_id?: string;
  readonly previous_attempt_id?: string;
}
const wrong = (pointer: string, code: string) =>
  new Problem("request.validation_failed", [{ pointer, code }]);
export class Steps {
  constructor(private readonly access: Access) {}
  ask(call: Call<typeof askForStep>) {
    const { action } = call.body;
    return this.access.run(
      call,
      (s) => {
        // What a run in an archived project left behind can still be settled.
        if (s.project.status !== "active" && action !== "run.settle")
          throw refuse("resource.conflict", "archived");
        return this.write(s, call.body, s.project.id);
      },
      undefined,
      action === "run.settle" ? "step.settle" : "step.ask",
    );
  }
  askForFolder(call: Call<typeof askForFolder>) {
    const asked = { ...call.body, action: "folder.open", environment_id: null } as const;
    return this.access.run(call, (s) => this.write(s, asked, null));
  }
  private async write(s: Scope, asked: Asked, project: string | null) {
    const { session, sessionRef } = s.call.principal;
    if (!session || !sessionRef) throw new Problem("auth.unauthenticated");
    const environment =
        project === null ? undefined : await this.environment(s, project, asked.environment_id),
      { hash } = this.fingerprint(s, asked, project, environment?.class);
    const id = uuid(),
      mfa_fresh = fresh(s.facts);
    const { rows } = await s.tx.query<{ asked_at: Date; expires_at: Date }>(
      `INSERT INTO policy.asked
 (id,tenant_id,user_id,environment_id,session_id,session_ref,mfa_fresh,asked_hash,expires_at)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,least(now()+$9*interval '1 second',$10::timestamptz)
 WHERE (SELECT count(*) FROM policy.asked WHERE tenant_id=$2 AND user_id=$3 AND used_at IS NULL
  AND expires_at>now())<$11 RETURNING asked_at,expires_at`,
      [
        id,
        s.tenant,
        s.actor,
        environment?.id ?? null,
        session,
        sessionRef,
        mfa_fresh,
        hash,
        ends.seconds.asked,
        await this.end(s),
        limits.openAsked,
      ],
    );
    const [row] = rows;
    if (!row) throw new Problem("quota.exceeded");
    const asked_id = external("ask", id),
      { action, resource, request_hash, environment_id, run_id } = asked;
    await s.audit("step.asked", "runtime_step", run_id ?? resource.id, {
      asked_id,
      step: action,
      resource_id: resource.id,
      environment_id,
      request_hash,
      asked_hash: hash,
      mfa_fresh,
    });
    return {
      id: asked_id,
      action,
      environment_id,
      asked_hash: hash,
      mfa_fresh,
      asked_at: row.asked_at.toISOString(),
      expires_at: row.expires_at.toISOString(),
    };
  }
  // Makes the same call as the service for decisions will, and holds the content against its hash. So nobody
  // asks for one thing while a program is told to do another one.
  private fingerprint(
    s: Scope,
    a: Asked,
    project: string | null,
    environment: EnvironmentClass | undefined,
  ) {
    const tenant_id = external("tnt", s.tenant);
    const facts: Facts = {
      action: a.action,
      request_hash: a.request_hash,
      ...(a.starts === undefined ? {} : { starts: a.starts }),
      ...(a.previous_attempt_id === undefined
        ? {}
        : { previous_attempt_id: a.previous_attempt_id }),
      tenant: { id: tenant_id, state: "active", kind: s.personal ? "personal" : "managed" },
      project_id: project && external("prj", project),
      subject: { type: "user", principal_id: external("usr", s.actor) },
      mode: actions[a.action].mode!,
      resources: [{ ...a.resource, tenant_id }],
      environment:
        environment && a.environment_id ? { class: environment, id: a.environment_id } : "none",
      run: a.run_id === undefined ? null : { run_id: a.run_id, attempt_id: a.attempt_id ?? null },
      budget: "not_tracked",
    };
    if (a.run_id === undefined && a.attempt_id !== undefined) throw wrong("/run_id", "required");
    const call = prepare(facts);
    // Where it is in the facts is not where it is in the request, so only the reason is told.
    if ("refused" in call) throw wrong("", call.refused);
    try {
      contentOf(call, a.content);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      throw wrong(e.at || "/content", e.code);
    }
    return asking(call);
  }
  private async environment(s: Scope, project: string, wire: string | null) {
    if (wire === null) return;
    const { rows } = await s.tx.query<{ id: string; class: EnvironmentClass }>(
      "SELECT id,class FROM control.project_environments WHERE id=$1 AND project_id=$2",
      [internal("env", wire), project],
    );
    if (!rows[0]) throw new Problem("resource.not_found");
    return rows[0];
  }
  // When the browser session ends if nobody uses it any more. A program that carries the person's token has
  // none, and then only the session at the identity provider counts.
  private async end(s: Scope) {
    const { via, webSession = null } = s.call.principal;
    if (via !== "cookie") return null;
    const { rows } = await s.tx.query<{ ends: Date; over: boolean }>(
      `SELECT e.ends,e.ends<now()+interval '1 second' AS over FROM control.web_sessions w,
 LATERAL (SELECT least(w.expires_at,w.last_used_at+w.idle_seconds*interval '1 second') AS ends) e
 WHERE w.id=$1 AND w.user_id=$2 AND w.ended_at IS NULL`,
      [webSession, s.actor],
    );
    if (!rows[0] || rows[0].over) throw new Problem("auth.session_revoked");
    return rows[0].ends;
  }
}
