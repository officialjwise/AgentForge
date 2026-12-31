// A made-up vault for one test: a directory with what it holds, and a program that is started like the
// client of the real one (fake-vault.mjs). Its keys are made for the test and thrown away.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { external, uuid } from "../src/common/ids";
import type { Connection } from "../src/vault/client";
import type { Json } from "../src/vault/document";
import { raw, signer, type Signer } from "../src/vault/keys";
const fake = pathToFileURL(resolve(__dirname, "../../test/fake-vault.mjs")).href;
export interface Behaviour {
  // Only for requests that contain these words. Without them for every request.
  readonly about?: string;
  // Before the store has looked at the request: it does nothing for a minute, is ended from outside,
  // or ends by itself with this exit code after these words.
  readonly hangs?: true;
  readonly dies?: true;
  readonly exits?: number;
  readonly says?: string;
  // Members of an answer about the sources of a scope that are different from what they should be.
  readonly sources?: { readonly [member: string]: Json };
  // An authenticated request is refused with this code.
  readonly refuses?: string;
  // Its own record of the refusal could not be written.
  readonly unrecorded?: true;
  // The exit code for a code that the contract does not have.
  readonly exit?: number;
  // Milliseconds before it goes on.
  readonly waits?: number;
  // Members of a served answer that are different from what they should be.
  readonly instead?: { readonly [member: string]: Json };
  // A custody history has the entries of this case as well, which the contract forbids.
  readonly mixes?: string;
  // After the attempt to release was recorded.
  readonly breaks?: "half" | "twice" | "too_much" | "dies" | "late" | "dies_after";
  readonly ends?: number;
}
export interface Recorded {
  readonly custody_id: string;
  readonly phase: string;
  readonly service_id: string;
  readonly tenant_id: string;
  readonly case_id: string;
  readonly principal: { readonly type: string; readonly id: string };
  readonly access_id: string;
  readonly attempt: number;
  readonly operation: string;
  readonly decision_id: string;
  readonly outcome_code: string | null;
  readonly evidence_ids: readonly string[] | null;
}
export interface HeldCase {
  tenant: string;
  versions: { version: string; digest: string; status: string; [member: string]: Json }[];
  conflict: string | null;
  [member: string]: unknown;
}
// A signed request as it arrived.
export interface Received {
  readonly request: { readonly [member: string]: Json } & {
    readonly operation: string;
    readonly access_id: string;
    readonly tenant_id: string;
    readonly case_id: string;
    readonly service_id: string;
    readonly scope_version: string;
    readonly query: { readonly [member: string]: Json };
  };
  readonly signature: { readonly value: string };
}
// One file for all vaults of this process, because each finds what it holds by its socket. macOS examines a new
// program at its first start, and that can take seconds. So it is started once before a test measures time.
let program: string | undefined;
function client() {
  if (program) return program;
  const folder = mkdtempSync(join(tmpdir(), "fake-vault-client-"));
  process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
  program = join(folder, "client");
  // The environment of the program is empty, so its first line has to name the interpreter.
  writeFileSync(program, `#!${process.execPath}\nimport(${JSON.stringify(fake)});\n`, {
    mode: 0o700,
  });
  spawnSync(program, ["status", "--socket", join(folder, "none.sock")], { cwd: "/", env: {} });
  return program;
}
export type FakeVault = ReturnType<typeof fakeVault>;
export function fakeVault() {
  const home = mkdtempSync(join(tmpdir(), "fake-vault-"));
  const at = (name: string) => join(home, name);
  const put = (name: string, value: unknown) =>
    writeFileSync(at(name), JSON.stringify(value), { mode: 0o600 });
  const lines = <T>(name: string) =>
    existsSync(at(name))
      ? readFileSync(at(name), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line) as T)
      : [];
  // The customer API and the relay are two services with a key each.
  const speakers = [1, 2].map(() => {
    const { privateKey } = generateKeyPairSync("ed25519");
    return signer(external("svc"), privateKey);
  });
  const [api, relay] = speakers as [Signer, Signer];
  const verified: Record<string, number | null> = {};
  const words: Record<string, string | null> = {};
  const enrolled: Record<string, readonly string[]> = {};
  const name = "vault-test-" + uuid();
  let vault: Record<string, unknown> = {
    vault_id: name,
    services: speakers.map(({ service, id, key }) => ({
      service_id: service,
      key_id: id,
      public_key: raw(key).toString("base64url"),
    })),
    started: Date.now(),
    verified,
  };
  const change = (more: Record<string, unknown>) =>
    put("vault.json", (vault = { ...vault, ...more }));
  change({});
  const evidence: Record<string, Json[]> = {};
  const connection: Connection = {
    program: client(),
    socket: at("vault.sock"),
    vault: name,
    signer: api,
  };
  // What it holds about each case, by the ID of the case.
  const scopes = () => lines<Record<string, HeldCase>>("scopes.json")[0] ?? {};
  return {
    connection,
    relay: { ...connection, signer: relay },
    // What it says about itself. `absent`: nobody listens.
    change,
    behave: (behaviour: Behaviour = {}) => put("behaviour.json", behaviour),
    // Null: this organization has not been verified since the start.
    verify(tenant_id: string, when: number | null = Date.now()) {
      verified[tenant_id] = when;
      change({ verified });
    },
    // Its word for one organization, whatever time it gives for the last verification. Null: it has
    // no word for it.
    word(tenant_id: string, word: string | null) {
      words[tenant_id] = word;
      change({ words });
    },
    // Which sources belong to an organization. Without this: every one that somebody names.
    enroll(tenant_id: string, sources: readonly string[]) {
      enrolled[tenant_id] = sources;
      change({ enrolled });
    },
    restart() {
      for (const name of readdirSync(home)) if (name.startsWith("closed-")) rmSync(at(name));
      change({ started: Date.now() });
    },
    hold(tenant_id: string, envelope: Json) {
      (evidence[tenant_id] ??= []).push(envelope);
      put("evidence.json", evidence);
    },
    // As if the scope had been registered by the control plane.
    register(scope: {
      readonly tenant_id: string;
      readonly case_id: string;
      readonly scope_version: string;
      readonly status: string;
      readonly purpose: string;
      readonly scope: Json;
      readonly digest: string;
    }) {
      const { tenant_id, case_id, scope_version: version, status, purpose, digest } = scope;
      const known = scopes(),
        versions = known[case_id]?.versions ?? [];
      put("scopes.json", {
        ...known,
        [case_id]: {
          tenant: tenant_id,
          versions: [...versions, { version, digest, status, purpose, resolution: "null" }],
          conflict: null,
          terms: scope.scope,
        },
      });
    },
    scopes,
    // What no vault does by itself: as if it had been restored from a copy, or changed by somebody.
    tamper: (change: (scopes: Record<string, HeldCase>) => void) => {
      const known = scopes();
      change(known);
      put("scopes.json", known);
    },
    ledger: () => lines<Recorded>("custody.jsonl"),
    received: () => lines<Received>("received.jsonl"),
    pids: () => lines<number[]>("pids.json").flat(),
    end: () => rmSync(home, { recursive: true, force: true }),
  };
}
