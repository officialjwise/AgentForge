// Applies the reviewed realm files to a Keycloak instance through its administration API.
// Safe to repeat: it creates what is missing, updates what the files manage, and leaves alone
// everything they do not mention, including accounts, sessions and changed passwords.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { publicJwk } from "./store.mjs";
import { totp } from "./totp.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
export const realms = () => [read("customer-realm.json"), read("staff-realm.json")];
const digestKey = "agentforge.config_digest";
const providerPrefixes = { google: "KC_GOOGLE", github: "KC_GITHUB" };

// ${NAME} has to be given. ${NAME:-value} has a value of its own for everybody who gives none.
export function substitute(value, vars) {
  if (typeof value === "string")
    return value.replace(/\$\{([A-Z_]+)(?::-([^}]+))?\}/g, (_, key, own) => {
      const found = vars[key] ?? own;
      if (found === undefined) throw Error("Realm file uses an unknown variable: " + key);
      return found;
    });
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]));
  return value;
}
// A provider is off without credentials, on with both, and an error with only one.
export function providerState(alias, secrets) {
  const prefix = providerPrefixes[alias];
  const id = secrets[prefix + "_CLIENT_ID"]?.trim() ?? "";
  const secret = secrets[prefix + "_CLIENT_SECRET"]?.trim() ?? "";
  if (!id && !secret) return { state: "not_configured" };
  if (!id || !secret)
    return { state: "incomplete", missing: prefix + (id ? "_CLIENT_SECRET" : "_CLIENT_ID") };
  return { state: "configured", id, secret };
}
const order = (value) =>
  Array.isArray(value)
    ? value.map(order)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, order(value[k])]),
        )
      : value;
const sha256 = (value) =>
  createHash("sha256")
    .update(JSON.stringify(order(value)))
    .digest("hex");

export class Admin {
  #token;
  #expires = 0;
  constructor(base, id, secret) {
    this.base = base;
    this.id = id;
    this.secret = secret;
  }
  async token() {
    if (this.#token && Date.now() < this.#expires) return this.#token;
    const res = await fetch(this.base + "/realms/master/protocol/openid-connect/token", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic " + Buffer.from(this.id + ":" + this.secret).toString("base64"),
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok)
      throw Error(
        "Keycloak refused the provisioning client (HTTP " +
          res.status +
          "). The stored credentials do not belong to this Keycloak database.",
      );
    const body = await res.json();
    this.#expires = Date.now() + (body.expires_in - 15) * 1000;
    return (this.#token = body.access_token);
  }
  async call(method, path, body, allow = []) {
    const res = await fetch(this.base + "/admin/realms" + path, {
      method,
      headers: {
        authorization: "Bearer " + (await this.token()),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30000),
    });
    const text = await res.text();
    if (allow.includes(res.status)) return undefined;
    // Response bodies can repeat submitted values, so only the short error field is reported.
    if (!res.ok) {
      let reason = "";
      try {
        const { errorMessage, error } = JSON.parse(text);
        reason = String(errorMessage ?? error ?? "").slice(0, 160);
      } catch {}
      throw Error(`Keycloak ${method} ${path} failed: HTTP ${res.status} ${reason}`);
    }
    const location = res.headers.get("location");
    return location && !text ? { id: location.split("/").pop() } : text ? JSON.parse(text) : {};
  }
  get = (path, allow) => this.call("GET", path, undefined, allow);
  post = (path, body, allow) => this.call("POST", path, body, allow);
  put = (path, body, allow) => this.call("PUT", path, body, allow);
  del = (path, body, allow) => this.call("DELETE", path, body, allow);
}

export async function reachable(base, seconds = 180) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    try {
      const res = await fetch(base + "/realms/master", { signal: AbortSignal.timeout(4000) });
      if (res.ok) return;
    } catch {}
    if (Date.now() > end) throw Error("Keycloak did not answer at " + base);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function scopes(kc, at, spec) {
  const live = await kc.get(at + "/client-scopes");
  const id = (name) => live.find((s) => s.name === name)?.id;
  for (const s of spec.scopes) {
    const body = {
      name: s.name,
      description: s.description,
      protocol: "openid-connect",
      attributes: s.attributes,
      protocolMappers: s.mappers.map((m) => ({ protocol: "openid-connect", ...m })),
    };
    if (!id(s.name))
      live.push({ name: s.name, id: (await kc.post(at + "/client-scopes", body)).id });
    else {
      const path = at + "/client-scopes/" + id(s.name);
      await kc.put(path, { ...body, protocolMappers: undefined });
      const mappers = await kc.get(path + "/protocol-mappers/models");
      for (const m of body.protocolMappers) {
        const old = mappers.find((x) => x.name === m.name);
        if (old) await kc.put(path + "/protocol-mappers/models/" + old.id, { ...m, id: old.id });
        else await kc.post(path + "/protocol-mappers/models", m);
      }
    }
  }
  // The page that asks for consent lists what is requested in this order.
  for (const [i, name] of (spec.consentOrder ?? []).entries()) {
    const path = at + "/client-scopes/" + id(name);
    const { attributes, ...s } = await kc.get(path);
    await kc.put(path, { ...s, attributes: { ...attributes, "gui.order": String(i + 1) } });
  }
  // Clients registered later receive only these scopes, so no token carries a realm role.
  for (const kind of ["default", "optional"]) {
    const path = at + "/default-" + kind + "-client-scopes";
    const wanted = kind === "default" ? spec.defaultScopes : [];
    const now = await kc.get(path);
    for (const s of now) if (!wanted.includes(s.name)) await kc.del(path + "/" + s.id);
    for (const name of wanted)
      if (!now.some((s) => s.name === name)) await kc.put(path + "/" + id(name));
  }
  return id;
}

async function clients(kc, at, spec, scopeId, secrets) {
  const find = async (clientId) =>
    (await kc.get(at + "/clients?clientId=" + encodeURIComponent(clientId)))[0];
  for (const { key, serviceAccountClientRoles, scopeMappings, ...c } of spec.clients) {
    const body = {
      ...c,
      protocol: "openid-connect",
      enabled: true,
      consentRequired: false,
      frontchannelLogout: false,
      attributes: { ...c.attributes },
      defaultClientScopes: c.defaultScopes,
      optionalClientScopes: c.optionalScopes,
    };
    delete body.defaultScopes;
    delete body.optionalScopes;
    if (key) {
      // The identity provider stores the public key only. The private key stays with its owner.
      body.clientAuthenticatorType = "client-jwt";
      body.attributes["use.jwks.string"] = "true";
      body.attributes["jwks.string"] = JSON.stringify({ keys: [publicJwk(secrets[key])] });
    }
    let live = await find(c.clientId);
    if (!live) {
      await kc.post(at + "/clients", body);
      live = await find(c.clientId);
    } else
      await kc.put(at + "/clients/" + live.id, {
        ...live,
        ...body,
        attributes: { ...live.attributes, ...body.attributes },
      });
    const path = at + "/clients/" + live.id;
    for (const kind of ["default", "optional"]) {
      const wanted = kind === "default" ? c.defaultScopes : c.optionalScopes;
      const now = await kc.get(path + "/" + kind + "-client-scopes");
      for (const s of now)
        if (!wanted.includes(s.name)) await kc.del(path + "/" + kind + "-client-scopes/" + s.id);
      for (const name of wanted)
        if (!now.some((s) => s.name === name))
          await kc.put(path + "/" + kind + "-client-scopes/" + scopeId(name));
    }
    // The roles its own account has, and the roles it may use for whoever signs in through it.
    const service = serviceAccountClientRoles && (await kc.get(path + "/service-account-user"));
    for (const [to, wanted] of [
      [at + "/users/" + service?.id + "/role-mappings/clients/", serviceAccountClientRoles],
      [path + "/scope-mappings/clients/", scopeMappings],
    ])
      for (const [target, roles] of Object.entries(wanted ?? {})) {
        const owner = await find(target);
        const list = [];
        for (const role of roles)
          list.push(await kc.get(at + "/clients/" + owner.id + "/roles/" + role));
        await kc.post(to + owner.id, list);
      }
  }
  // Keycloak brings applications of its own. On some of them somebody changes how they sign in: where the
  // rules for that are kept in AgentForge, those would be a way around them. The ones for administrators
  // have no use in these realms, and the one for a command line takes a password without any page.
  for (const clientId of spec.disabledClients) {
    const live = await find(clientId);
    if (live.enabled) await kc.put(at + "/clients/" + live.id, { ...live, enabled: false });
  }
}
// Clients that are on and that the realm file does not name. One that only checks tokens signs nobody
// in. One that the gateway registered for a program is known by its name, and no person can use it.
export function undeclared(spec, live) {
  const own = spec.clients.map((c) => c.clientId);
  const named = [...own, ...spec.builtInClients, ...spec.disabledClients];
  const ofProgram = (c) =>
    !!spec.registeredClients &&
    new RegExp(spec.registeredClients).test(c.name) &&
    ![
      c.publicClient,
      c.standardFlowEnabled,
      c.implicitFlowEnabled,
      c.directAccessGrantsEnabled,
    ].includes(true);
  return live
    .filter((c) => c.enabled && !c.bearerOnly && !named.includes(c.clientId) && !ofProgram(c))
    .map((c) => c.clientId);
}

// Flows are versioned by name. A changed flow gets a new alias, so a running sign-in never
// changes under a user and the previous flow stays available for a rollback.
async function flows(kc, at, spec) {
  const existing = new Set((await kc.get(at + "/authentication/flows")).map((f) => f.alias));
  const described = new Map();
  async function configure(execution, provider, alias, config) {
    if (!described.has(provider)) {
      const d = await kc.get(at + "/authentication/config-description/" + provider);
      described.set(provider, new Set((d.properties ?? []).map((p) => p.name)));
    }
    const known = described.get(provider);
    for (const key of Object.keys(config))
      if (!key.startsWith("default.reference.") && !known.has(key))
        throw Error(`Authenticator ${provider} has no setting named ${key}`);
    await kc.post(at + "/authentication/executions/" + execution + "/config", { alias, config });
  }
  async function build(alias, steps) {
    const path = at + "/authentication/flows/" + encodeURIComponent(alias) + "/executions";
    for (const [i, step] of steps.entries()) {
      const child = step.flow && alias.split(" ")[0] + " " + step.flow;
      if (child)
        await kc.post(path + "/flow", { alias: child, type: "basic-flow", description: "" });
      else await kc.post(path + "/execution", { provider: step.authenticator });
      const list = await kc.get(path);
      const own = list.filter((e) => e.level === 0);
      const last = own[own.length - 1];
      if (child ? last.displayName !== child : last.providerId !== step.authenticator)
        throw Error("Unexpected order while building flow " + alias);
      await kc.put(path, { ...last, requirement: step.requirement });
      if (step.config)
        await configure(last.id, step.authenticator, `${alias} ${i + 1}`, step.config);
      if (child) await build(child, step.steps);
    }
  }
  const bind = {};
  for (const flow of spec.flows) {
    if (!existing.has(flow.alias)) {
      await kc.post(at + "/authentication/flows", {
        alias: flow.alias,
        description: flow.description,
        providerId: "basic-flow",
        topLevel: true,
        builtIn: false,
      });
      try {
        await build(flow.alias, flow.steps);
      } catch (e) {
        // Never leave a half-built flow behind: a repeat would treat it as finished.
        const made = (await kc.get(at + "/authentication/flows")).find(
          (f) => f.alias === flow.alias,
        );
        if (made) await kc.del(at + "/authentication/flows/" + made.id);
        throw e;
      }
    }
    if (flow.bind) bind[flow.bind] = flow.alias;
  }
  if (Object.keys(bind).length) await kc.put(at, bind);
}

async function identityProviders(kc, at, spec, secrets) {
  const states = {};
  for (const { credentials, ...p } of spec.identityProviders) {
    const state = providerState(p.alias, secrets);
    states[p.alias] =
      state.state === "incomplete" ? "disabled: " + state.missing + " is missing" : state.state;
    const live = await kc.get(at + "/identity-provider/instances/" + p.alias, [404]);
    const on = state.state === "configured";
    const body = {
      ...p,
      enabled: on,
      config: {
        ...p.config,
        clientId: on ? state.id : "not-configured",
        clientSecret: on ? state.secret : "not-configured",
      },
    };
    if (live)
      await kc.put(at + "/identity-provider/instances/" + p.alias, {
        ...live,
        ...body,
        config: { ...live.config, ...body.config },
      });
    else await kc.post(at + "/identity-provider/instances", body);
  }
  return states;
}

async function accounts(kc, at, spec, stored) {
  for (const r of spec.roles)
    if (!(await kc.get(at + "/roles/" + encodeURIComponent(r.name), [404])))
      await kc.post(at + "/roles", r);
  const groupId = {};
  for (const g of spec.groups) {
    const tree = await kc.get(at + "/groups?briefRepresentation=false");
    let parent = tree.find((x) => x.name === g.name);
    if (!parent)
      parent = await kc.post(at + "/groups", {
        name: g.name,
        description: g.description,
      });
    const roles = [];
    for (const r of g.roles) roles.push(await kc.get(at + "/roles/" + encodeURIComponent(r)));
    await kc.post(at + "/groups/" + parent.id + "/role-mappings/realm", roles);
    const children = await kc.get(at + "/groups/" + parent.id + "/children?max=100");
    for (const name of g.children)
      groupId[name] = (
        children.find((c) => c.name === name) ??
        (await kc.post(at + "/groups/" + parent.id + "/children", { name }))
      ).id;
  }
  let created = 0;
  for (const u of spec.users) {
    const query = "/users?exact=true&username=" + encodeURIComponent(u.email);
    if ((await kc.get(at + query)).length) continue;
    const s = stored[spec.realm][u.email];
    const { id } = await kc.post(at + "/users", {
      username: u.email,
      email: u.email,
      emailVerified: u.emailVerified ?? true,
      enabled: true,
      firstName: u.name[0],
      lastName: u.name[1],
      credentials: [
        { type: "password", value: s.password, temporary: false },
        ...(s.totp
          ? [
              {
                type: "otp",
                userLabel: "Generated development authenticator",
                secretData: JSON.stringify({ value: s.totp }),
                credentialData: JSON.stringify({
                  subType: "totp",
                  digits: 6,
                  counter: 0,
                  period: 30,
                  algorithm: "HmacSHA1",
                }),
              },
            ]
          : []),
      ],
    });
    await kc.put(at + "/users/" + id + "/groups/" + groupId[u.group]);
    created++;
  }
  return created;
}

// A step a person can be asked to take. An entry is its name, or its name and settings.
const requiredActions = (spec) =>
  (spec.requiredActions ?? []).map((a) => (typeof a === "string" ? { alias: a, config: {} } : a));
// Those that are on although the file wants no others than its own. Keycloak brings some that are on in
// every new realm, and an update can bring more.
const unlisted = (spec, live) => {
  const own = requiredActions(spec).map((a) => a.alias);
  return spec.otherRequiredActions === "disabled"
    ? live.filter((a) => a.enabled && !own.includes(a.alias))
    : [];
};
export function configDigest(spec, vars, secrets) {
  const keys = spec.clients.filter((c) => c.key).map((c) => publicJwk(secrets[c.key]).kid);
  const providers = spec.identityProviders.map((p) => {
    const s = providerState(p.alias, secrets);
    return [p.alias, s.state, s.id ? sha256([s.id, s.secret]) : ""];
  });
  return sha256([substitute(spec, vars), keys, providers]);
}

export async function provisionRealm(kc, file, vars, secrets, stored, force = false) {
  const spec = substitute(file, vars);
  const at = "/" + spec.realm;
  const digest = configDigest(file, vars, secrets);
  const live = await kc.get(at, [404]);
  if (live && !force && live.attributes?.[digestKey] === digest)
    return { realm: spec.realm, result: "unchanged" };
  if (!live) await kc.post("", { realm: spec.realm, ...spec.settings });
  else
    await kc.put(at, {
      ...spec.settings,
      attributes: { ...live.attributes, ...spec.settings.attributes },
    });
  const scopeId = await scopes(kc, at, spec);
  await clients(kc, at, spec, scopeId, secrets);
  await flows(kc, at, spec);
  const providers = await identityProviders(kc, at, spec, secrets);
  const path = at + "/authentication/required-actions";
  for (const { alias, config } of requiredActions(spec)) {
    const action = await kc.get(path + "/" + alias);
    const wanted = { ...action, enabled: true, config: { ...action.config, ...config } };
    if (!same(action, wanted)) await kc.put(path + "/" + alias, wanted);
  }
  for (const action of unlisted(spec, await kc.get(path)))
    await kc.put(path + "/" + action.alias, { ...action, enabled: false });
  const created = await accounts(kc, at, spec, stored);
  // Written last: an interrupted run has no digest, so the next one finishes the work.
  const now = await kc.get(at);
  await kc.put(at, { attributes: { ...now.attributes, [digestKey]: digest } });
  return { realm: spec.realm, result: live ? "updated" : "created", accounts: created, providers };
}

export async function administrator(kc, secrets) {
  const at = "/master";
  await kc.put(at, {
    bruteForceProtected: true,
    failureFactor: 5,
    eventsEnabled: true,
    adminEventsEnabled: true,
    passwordPolicy: "length(16) and notUsername(undefined)",
  });
  const name = secrets.KC_ADMIN_USERNAME;
  if ((await kc.get(at + "/users?exact=true&username=" + encodeURIComponent(name))).length)
    return "kept";
  const { id } = await kc.post(at + "/users", {
    username: name,
    email: name + "@agentforge.test",
    emailVerified: true,
    enabled: true,
    firstName: "Local",
    lastName: "Administrator",
    credentials: [{ type: "password", value: secrets.KC_ADMIN_PASSWORD, temporary: false }],
  });
  await kc.post(at + "/users/" + id + "/role-mappings/realm", [await kc.get(at + "/roles/admin")]);
  return "created";
}

const same = (a, b) => JSON.stringify(order(a)) === JSON.stringify(order(b));
// Compares a live realm with its file. Returns the paths that differ, never the values.
export async function drift(kc, file, vars, secrets) {
  const spec = substitute(file, vars);
  const at = "/" + spec.realm;
  const live = await kc.get(at, [404]);
  if (!live) return ["realm"];
  const out = [];
  for (const [k, v] of Object.entries(spec.settings))
    if (k === "attributes" || k === "smtpServer") {
      for (const [a, x] of Object.entries(v))
        if (String(live[k]?.[a]) !== String(x)) out.push(k + "." + a);
    } else if (k === "eventsListeners") {
      if (!same([...(live[k] ?? [])].sort(), [...v].sort())) out.push(k);
    } else if (!same(live[k], v)) out.push(k);
  for (const c of spec.clients) {
    const l = (await kc.get(at + "/clients?clientId=" + encodeURIComponent(c.clientId)))[0];
    if (!l) {
      out.push("client " + c.clientId);
      continue;
    }
    for (const k of [
      "publicClient",
      "standardFlowEnabled",
      "implicitFlowEnabled",
      "directAccessGrantsEnabled",
      "serviceAccountsEnabled",
      "fullScopeAllowed",
    ])
      if (l[k] !== c[k]) out.push(`client ${c.clientId}.${k}`);
    if (!same([...l.redirectUris].sort(), [...c.redirectUris].sort()))
      out.push(`client ${c.clientId}.redirectUris`);
    if ((l.baseUrl ?? "") !== (c.baseUrl ?? "")) out.push(`client ${c.clientId}.baseUrl`);
    for (const [k, v] of Object.entries(c.attributes ?? {}))
      if (l.attributes?.[k] !== v) out.push(`client ${c.clientId}.${k}`);
    if (c.key && l.attributes?.["jwks.string"]?.includes(publicJwk(secrets[c.key]).kid) !== true)
      out.push(`client ${c.clientId}.key`);
    if (!same([...l.defaultClientScopes].sort(), [...c.defaultScopes].sort()))
      out.push(`client ${c.clientId}.defaultScopes`);
    const { realmMappings = [], clientMappings = {} } = await kc.get(
      at + "/clients/" + l.id + "/scope-mappings",
    );
    const roles = Object.entries(clientMappings).map(([k, v]) => [
      k,
      v.mappings.map((r) => r.name),
    ]);
    if (realmMappings.length || !same(Object.fromEntries(roles), c.scopeMappings ?? {}))
      out.push(`client ${c.clientId}.scopeMappings`);
  }
  for (const clientId of spec.disabledClients) {
    const [l] = await kc.get(at + "/clients?clientId=" + encodeURIComponent(clientId));
    if (l?.enabled !== false) out.push(`client ${clientId}.enabled`);
  }
  const all = [];
  for (let page; page?.length !== 0; all.push(...page))
    page = await kc.get(at + `/clients?first=${all.length}&max=200`);
  for (const clientId of undeclared(spec, all)) out.push(`client ${clientId} is not in the file`);
  const listed = await kc.get(at + "/client-scopes");
  for (const [i, name] of (spec.consentOrder ?? []).entries())
    if (listed.find((s) => s.name === name)?.attributes?.["gui.order"] !== String(i + 1))
      out.push("scope " + name + ".gui.order");
  for (const f of spec.flows) if (f.bind && live[f.bind] !== f.alias) out.push(f.bind);
  for (const { alias, config } of requiredActions(spec)) {
    const l = await kc.get(at + "/authentication/required-actions/" + alias);
    if (!l.enabled || Object.entries(config).some(([k, v]) => l.config?.[k] !== v))
      out.push("required action " + alias);
  }
  for (const { alias } of unlisted(spec, await kc.get(at + "/authentication/required-actions")))
    out.push("required action " + alias + " is not in the file");
  for (const p of spec.identityProviders) {
    const l = await kc.get(at + "/identity-provider/instances/" + p.alias, [404]);
    const { credentials: _, config, ...settings } = p;
    const on = providerState(p.alias, secrets).state === "configured";
    if (
      !l ||
      l.enabled !== on ||
      Object.entries(settings).some(([k, v]) => l[k] !== v) ||
      Object.entries(config).some(([k, v]) => l.config[k] !== v)
    )
      out.push("identity provider " + p.alias);
  }
  return out;
}
// Keycloak keeps these lists without an order and returns them as its storage does. That can change
// with a restart although nothing they hold did. In every other list the order counts.
const unordered = new Set([
  "enabledEventTypes",
  "eventsListeners",
  "protocolMappers",
  "redirectUris",
  "requiredCredentials",
  "subGroups",
  "supportedLocales",
]);
const text = (value) => JSON.stringify(order(value));
const settled = (value) =>
  Array.isArray(value)
    ? value.map(settled)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value).map(([k, v]) => {
            const x = settled(v);
            if (unordered.has(k) && Array.isArray(x))
              x.sort((a, b) => (text(a) < text(b) ? -1 : 1));
            return [k, x];
          }),
        )
      : value;
const digest = (value) => sha256(settled(value));
// One digest for each, by the name that is unique in a realm. So the order of the list does not
// matter, and a difference says where it is.
const each = (list, key) => Object.fromEntries(list.map((x) => [x[key], digest(x)]));

// Digests of what the realm holds, used to show that a restart changed nothing.
export async function snapshot(kc, realm) {
  const at = "/" + realm;
  const strip = (list, ...keys) =>
    list
      .map((x) => Object.fromEntries(keys.map((k) => [k, x[k]])))
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  const live = await kc.get(at);
  const clientsLive = await kc.get(at + "/clients?max=500");
  const users = await kc.get(at + "/users?max=500");
  const groups = await kc.get(at + "/groups");
  const flowsLive = await kc.get(at + "/authentication/flows");
  const executions = [];
  for (const f of flowsLive.filter((x) => !x.builtIn && x.topLevel))
    executions.push({
      alias: f.alias,
      executions: strip(
        await kc.get(at + "/authentication/flows/" + encodeURIComponent(f.alias) + "/executions"),
        "id",
        "displayName",
        "requirement",
        "level",
        "index",
      ),
    });
  const parts = {
    settings: digest(live),
    clients: digest(strip(clientsLive, "id", "clientId", "redirectUris", "attributes")),
    scopes: each(await kc.get(at + "/client-scopes"), "name"),
    flows: each(executions, "alias"),
    providers: each(await kc.get(at + "/identity-provider/instances"), "alias"),
    groups: each(groups, "name"),
    users: digest(strip(users, "id", "username", "email", "emailVerified", "enabled")),
  };
  return {
    parts,
    counts: {
      clients: clientsLive.length,
      users: users.length,
      groups: groups.reduce((n, g) => n + 1 + (g.subGroupCount ?? 0), 0),
      flows: executions.length,
    },
  };
}
export { totp };
