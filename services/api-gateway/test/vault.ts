// A made-up vault for one test: a directory with what it holds, and a program that is started like the
// client of the real one (fake-vault.mjs). Its keys are made for the test and thrown away.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { external, uuid } from "../src/common/ids";
import type { Connection } from "../src/vault/client";
import type { Json } from "../src/vault/document";
import { raw, signer } from "../src/vault/keys";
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
// A signed request as it arrived.
export interface Received {
  readonly request: { readonly [member: string]: Json } & {
    readonly operation: string;
    readonly access_id: string;
    readonly tenant_id: string;
    readonly case_id: string;
    readonly query: { readonly [member: string]: Json };
  };
  readonly signature: { readonly value: string };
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
  // The environment of the program is empty, so its first line has to name the interpreter.
  writeFileSync(at("client"), `#!${process.execPath}\nimport(${JSON.stringify(fake)});\n`, {
    mode: 0o700,
  });
  const { privateKey } = generateKeyPairSync("ed25519");
  const mine = signer(external("svc"), privateKey);
  const verified: Record<string, number | null> = {};
  const name = "vault-test-" + uuid();
  let vault: Record<string, unknown> = {
    vault_id: name,
    services: [
      {
        service_id: mine.service,
        key_id: mine.id,
        public_key: raw(privateKey).toString("base64url"),
      },
    ],
    started: Date.now(),
    verified,
  };
  const change = (more: Record<string, unknown>) =>
    put("vault.json", (vault = { ...vault, ...more }));
  change({});
  const evidence: Record<string, Json[]> = {};
  const connection: Connection = {
    program: at("client"),
    socket: at("vault.sock"),
    vault: name,
    signer: mine,
  };
  return {
    connection,
    // What it says about itself. `absent`: nobody listens.
    change,
    behave: (behaviour: Behaviour = {}) => put("behaviour.json", behaviour),
    // Null: this organization has not been verified since the start.
    verify(tenant_id: string, when: number | null = Date.now()) {
      verified[tenant_id] = when;
      change({ verified });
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
      const [scopes = {}] = lines<Record<string, { versions: Json[] }>>("scopes.json");
      const versions = scopes[case_id]?.versions ?? [];
      put("scopes.json", {
        ...scopes,
        [case_id]: {
          tenant: tenant_id,
          versions: [...versions, { version, digest, status, purpose, resolution: "null" }],
          conflict: null,
          terms: scope.scope,
        },
      });
    },
    ledger: () => lines<Recorded>("custody.jsonl"),
    received: () => lines<Received>("received.jsonl"),
    pids: () => lines<number[]>("pids.json").flat(),
    end: () => rmSync(home, { recursive: true, force: true }),
  };
}
