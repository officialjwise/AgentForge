import { Reply, type Call } from "../../api/http";
import { contains, paginate } from "../../api/paging";
import type { Access, Loader, Scope } from "../../authz/access";
import type { Vault } from "../../common/crypto";
import { Problem } from "../../common/errors/problem";
import { external, internal, uuid } from "../../common/ids";
import { limits } from "../../config/config";
import { requireFeature, used, type EntitlementProvider } from "../../entitlements/provider";
import { usable, type PublicKey, type Registrar, type Ticket } from "../../identity/registrar";
import type {
  createServiceIdentity,
  disableServiceIdentity,
  getServiceIdentity,
  listServiceIdentities,
  rotateServiceIdentity,
  updateServiceIdentity,
} from "./operations";
interface Row {
  id: string;
  name: string;
  kind: "runtime_worker" | "collector" | "automation" | "integration" | "internal";
  status: "active" | "disabled";
  idp_client_id: string;
  credential: "client_secret" | "private_key";
  secret_issued_at: Date;
  allowed_actions: string[];
  created_by: string;
  creator: string | null;
  revision: number;
  created_at: Date;
  updated_at: Date;
}
// A pending row has no client yet. It exists only inside the transaction that creates it.
const columns = `i.id,i.name,i.kind,i.status,i.idp_client_id,i.credential,i.secret_issued_at,
 i.allowed_actions,i.created_by,coalesce(u.display_name,u.name) AS creator,i.revision,i.created_at,
 i.updated_at FROM control.service_identities i LEFT JOIN control.users u ON u.id=i.created_by
 WHERE i.organization_id=$1 AND i.status<>'pending'`;
const wire = (r: Row) => ({
  id: external("svc", r.id),
  name: r.name,
  kind: r.kind,
  status: r.status,
  client_id: r.idp_client_id,
  credential: r.credential,
  credential_issued_at: r.secret_issued_at.toISOString(),
  allowed_actions: r.allowed_actions,
  created_by: { user_id: external("usr", r.created_by), name: r.creator },
  revision: r.revision,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});
const purpose = "service-registration";
const type = "service_identity";
async function find(s: Scope, id: string | undefined) {
  const { rows } = await s.tx.query<Row>("SELECT " + columns + " AND i.id=$2", [
    s.organization.id,
    id,
  ]);
  return rows[0];
}
export class ServiceIdentities {
  constructor(
    private readonly access: Access,
    private readonly entitlements: EntitlementProvider,
    private readonly registrar: Registrar,
    private readonly vault: Vault,
    private readonly issuer: string,
  ) {}
  list(call: Call<typeof listServiceIdentities>) {
    const { q, status } = call.query;
    return this.access.run(call, (s) =>
      paginate(
        this.access.cfg,
        call,
        async (after, limit) =>
          (
            await s.tx.query<Row>(
              "SELECT " +
                columns +
                ` AND ($2::uuid IS NULL OR i.id>$2) AND ($4::text IS NULL OR i.name ILIKE $4)
 AND ($5::text IS NULL OR i.status=$5) ORDER BY i.id LIMIT $3`,
              [s.organization.id, after, limit, q && contains(q), status],
            )
          ).rows,
        (r) => r.id,
        wire,
      ),
    );
  }
  get(call: Call<typeof getServiceIdentity>) {
    return this.access.run(call, async (s) => {
      const found = await find(s, internal("svc", call.params.service_identity_id));
      if (!found) throw new Problem("resource.not_found");
      return wire(found);
    });
  }
  create(call: Call<typeof createServiceIdentity>) {
    const { name, kind, allowed_actions, public_key } = call.body;
    if (public_key) usable(public_key, "/public_key");
    return this.access.run(call, async (s) => {
      await this.room(s);
      const id = uuid(),
        service_identity_id = external("svc", id);
      // A name that is taken fails here, before the identity provider hears of it.
      await s.tx.query(
        `INSERT INTO control.service_identities
 (id,tenant_id,organization_id,name,kind,allowed_actions,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, s.tenant, s.organization.id, name, kind, [...allowed_actions].sort(), s.actor],
      );
      const secret = await this.issue(s, id, public_key);
      await s.audit("service_identity.created", type, service_identity_id, {
        kind,
        allowed_actions: [...allowed_actions].sort(),
        credential: public_key ? "private_key" : "client_secret",
      });
      await s.emit("service_identity.created", service_identity_id, {
        organization_id: external("org", s.organization.id),
        service_identity_id,
        kind,
        created_by: external("usr", s.actor),
      });
      return this.shown(s, id, secret);
    });
  }
  update(call: Call<typeof updateServiceIdentity>) {
    const { service_identity_id } = call.params,
      id = internal("svc", service_identity_id),
      actions = call.body.allowed_actions && [...call.body.allowed_actions].sort();
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.service_identities SET name=coalesce($3,name),
 allowed_actions=coalesce($4,allowed_actions),revision=revision+1,updated_at=now()
 WHERE id=$1 AND revision=$2`,
          [id, call.revision, call.body.name, actions],
        );
        if (!rowCount) throw new Problem("precondition.failed");
        await s.audit("service_identity.updated", type, service_identity_id, {
          changed: Object.keys(call.body).sort(),
          ...(actions ? { allowed_actions: actions } : {}),
        });
        return wire((await find(s, id))!);
      },
      this.exists(id),
    );
  }
  rotate(call: Call<typeof rotateServiceIdentity>) {
    const { service_identity_id } = call.params,
      { public_key } = call.body,
      id = internal("svc", service_identity_id);
    if (public_key) usable(public_key, "/public_key");
    return this.access.run(
      call,
      async (s) => {
        const { status } = (await find(s, id))!;
        if (status === "disabled") await this.room(s);
        else await this.forget(s, id!);
        const secret = await this.issue(s, id!, public_key);
        await s.audit("service_identity.credential_issued", type, service_identity_id, {
          credential: public_key ? "private_key" : "client_secret",
          enabled: status === "disabled",
        });
        return this.shown(s, id!, secret);
      },
      this.exists(id),
    );
  }
  disable(call: Call<typeof disableServiceIdentity>) {
    const { service_identity_id } = call.params,
      id = internal("svc", service_identity_id);
    return this.access.run(
      call,
      async (s) => {
        const { rowCount } = await s.tx.query(
          `UPDATE control.service_identities SET status='disabled',revision=revision+1,
 updated_at=now() WHERE id=$1 AND status='active'`,
          [id],
        );
        await s.audit("service_identity.disabled", type, service_identity_id, {
          changed: !!rowCount,
        });
        if (rowCount) {
          await this.forget(s, id!);
          await s.emit("service_identity.disabled", service_identity_id, {
            organization_id: external("org", s.organization.id),
            service_identity_id,
            disabled_by: external("usr", s.actor),
          });
        }
        return wire((await find(s, id))!);
      },
      this.exists(id),
    );
  }
  private async room(s: Scope) {
    const at = { tenant: s.tenant, organization: s.organization.id };
    await requireFeature(s.tx, this.entitlements, at, "service_identities");
    if ((await used(s.tx, at.organization)).service_identities >= limits.serviceIdentities)
      throw new Problem("quota.exceeded");
  }
  // A new client at the identity provider takes the place of the current one. If this transaction
  // fails, the new one is removed again and the current one never stopped working.
  private async issue(s: Scope, id: string, key?: PublicKey) {
    const { client, secret, ticket } = await this.registrar.register(external("svc", id), key);
    s.undo.push(() => this.registrar.remove(ticket));
    await s.tx.query(
      `UPDATE control.service_identities SET status='active',idp_client_id=$2,registration=$3,
 credential=$4,secret_issued_at=now(),
 revision=CASE status WHEN 'pending' THEN revision ELSE revision+1 END,updated_at=now() WHERE id=$1`,
      [id, client, this.vault.seal(purpose, id, ticket), key ? "private_key" : "client_secret"],
    );
    return secret;
  }
  // The current client is removed once the change is committed. From then on its name means nothing
  // here, so its tokens are refused whether or not the provider could be told.
  private async forget(s: Scope, id: string) {
    const { rows } = await s.tx.query<{ registration: Buffer }>(
      "SELECT registration FROM control.service_identities WHERE id=$1",
      [id],
    );
    const ticket = this.vault.open<Ticket>(purpose, id, rows[0]!.registration);
    if (ticket) s.after.push(() => this.registrar.remove(ticket));
  }
  // The secret goes into this one answer and is stored nowhere, not even for a repeated request.
  private async shown(s: Scope, id: string, client_secret: string | null) {
    const { issuer } = this;
    const view = { ...wire((await find(s, id))!), issuer, client_secret: null as string | null };
    return new Reply(view, { once: { client_secret } });
  }
  private exists(id: string | undefined): Loader {
    return async (s) => ((await find(s, id)) ? {} : undefined);
  }
}
