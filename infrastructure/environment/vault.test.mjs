// The evidence vault for development that stays: making it once, starting it again, and removing it and
// nothing else. Small programs stand in for those of the vault here. `pnpm backend:test kept` does the same
// with the real ones.
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { read, Stop } from "./local.mjs";
import { KeptVault } from "./vault.mjs";

const folder = mkdtempSync(join(tmpdir(), "af-kept-")),
  native = join(folder, "native"),
  keys = join(folder, "keys"),
  calls = join(native, "calls"),
  broken = join(native, "broken");
const started = [];
after(async () => {
  for (const vault of started) if (vault.exists) await vault.stop().catch(() => {});
  rmSync(folder, { recursive: true });
});

// Every stand-in is this program. It answers like the real one as far as the tool looks at the answer, keeps
// what it was told in one file, and notes every call. The file `broken` names a command that fails.
const standIn = `#!${process.execPath}
const { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { createConnection, createServer } = require("node:net");
const { join } = require("node:path");
const name = process.argv[1].split("/").at(-1), args = process.argv.slice(2);
const at = args.findIndex((a) => a.startsWith("--")), command = args.slice(0, at).join(" ");
const all = (flag) => args.flatMap((a, i) => (a === "--" + flag ? [args[i + 1]] : []));
const [root] = all("root"), file = root && join(root, "state.json");
const state = () => JSON.parse(readFileSync(file, "utf8")), keep = (s) => writeFileSync(file, JSON.stringify(s));
const say = (o) => process.stdout.write(JSON.stringify(o));
appendFileSync(${JSON.stringify(calls)}, name + " " + command + "\\n");
if (existsSync(${JSON.stringify(broken)}) && readFileSync(${JSON.stringify(broken)}, "utf8") === name + " " + command) {
  console.error("a planted failure\\nand more");
  process.exit(5);
}
const enroll = (e) => { const s = state(); s.enrollments.push({ status: "active", source_ids: [], ...e }); keep(s); say({}); };
const does = {
  "forge-evidence vault init"() {
    for (const f of [root, ...all("keystore"), ...all("anchors")]) mkdirSync(f);
    keep({ configuration: { vault_id: all("vault-id")[0], data_class: "synthetic_development",
      accept_unsigned: args.includes("--accept-unsigned") }, enrollments: [], records: {}, state: "ready" });
    say({});
  },
  "forge-evidence vault status"() { say({ configuration: state().configuration }); },
  "forge-evidence registry show"() { say({ enrollments: state().enrollments }); },
  "forge-evidence service enroll"() {
    enroll({ submitter_type: "service", submitter_id: all("service")[0], tenant_id: null,
      signing_key_ids: ["key-" + all("signing-key")[0]] });
  },
  "forge-evidence enroll"() {
    readFileSync(all("certificate")[0]);
    enroll({ submitter_type: "collector", submitter_id: all("collector")[0], tenant_id: all("tenant")[0],
      source_ids: all("source"), signing_key_ids: ["key-" + all("signing-key")[0]] });
  },
  "forge-evidence ingest"() {
    const s = state(), { tenant_id } = s.enrollments.find((e) => e.submitter_id === all("collector")[0]);
    s.records[tenant_id] = (s.records[tenant_id] ?? 0) + all("file").length;
    keep(s);
    say({ batches: all("file").map(() => ({ status: "accepted" })) });
  },
  "forge-dev-pki "() {
    mkdirSync(all("out")[0]);
    writeFileSync(join(all("out")[0], "collector-" + all("collector")[0] + ".crt"), "made up");
  },
  "forge-ingest-test-client "() {
    const files = Array.from({ length: Number(all("batches")[0]) }, (_, i) => "batch-" + i);
    say({ files, public_key: "of-" + all("collector")[0] });
  },
  "forge-accessd serve"() {
    const [socket] = all("socket");
    rmSync(socket, { force: true });
    const server = createServer((c) => {
      const s = state(), tenants = Object.keys(s.records).map((tenant_id) => ({ tenant_id, state: s.state }));
      c.end(JSON.stringify({ vault_id: s.configuration.vault_id, state: "ready", tenants }));
    }).listen(socket);
    // While it ends its command is another one, as with a real process, and the last thing it does is to write.
    process.on("SIGTERM", () => {
      process.title = "ending";
      server.close();
      setTimeout(() => appendFileSync(join(root, "ended"), "whole\\n"), 300);
    });
    console.log("serving");
  },
  "forge-accessd status"() {
    createConnection(all("socket")[0]).on("error", () => process.exit(2)).pipe(process.stdout);
  },
};
does[name + " " + command]();
`;
for (const program of [
  "forge-forensics/cli/forge-evidence",
  "forge-forensics/access-service/forge-accessd",
  "forge-forensics/server/forge-ingest-test-client",
  "forge-sensor/tls/forge-dev-pki",
]) {
  const file = join(native, program);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, standIn, { mode: 0o755 });
}
mkdirSync(keys, { mode: 0o700 });
const key = (name, more = {}) =>
  writeFileSync(
    join(keys, name + ".public.json"),
    JSON.stringify({
      service_id: "svc_" + name,
      key_id: "key-" + name,
      public_key: name,
      test_only: true,
      ...more,
    }),
  );
key("api");
key("relay");

const tenant = (digit) => "tnt_" + digit.repeat(26);
const organizations = [
  { tenant_id: tenant("1"), name: "Northwind Labs", sources: ["example-build-server"] },
  { tenant_id: tenant("2"), name: "Olivia", sources: ["example-own-machine"] },
];
const nobody = () => assert.fail("An existing vault does not ask for organizations");
const mine = "# mine\nPG_PORT=6000\nEVIDENCE_SOCKET=\nLAST=1\n";
// A vault of its own for every test, and what was called for it since the last look.
function place(name, env = mine) {
  const home = join(folder, name, "kept"),
    settings = join(folder, name + ".env"),
    said = [];
  writeFileSync(settings, env, { mode: 0o600 });
  const vault = new KeptVault({ home, native, keys, settings, say: (text) => said.push(text) });
  started.push(vault);
  const state = join(home, "vault", "state.json");
  return {
    home,
    settings,
    said,
    vault,
    tell: (changes) =>
      writeFileSync(state, JSON.stringify(changes(JSON.parse(readFileSync(state, "utf8"))))),
    held: () => readFileSync(state, "utf8"),
    about: () => readFileSync(join(home, "kept.json"), "utf8"),
  };
}
function called(during) {
  writeFileSync(calls, "");
  return during().then(() =>
    [...new Set(readFileSync(calls, "utf8").trim().split("\n"))].filter(Boolean).sort(),
  );
}
const refuses = (doing, what) =>
  assert.rejects(doing, (e) => e instanceof Stop && what.test(e.message));

test("the first start makes it, and a second start changes nothing", async () => {
  const { home, settings, said, vault, held, about } = place("first");
  assert.equal(vault.exists, false);
  assert.deepEqual(await vault.start(() => organizations), { made: true, started: true });
  const {
    enrollments,
    records,
    configuration: { vault_id, ...configuration },
  } = JSON.parse(held());
  assert.match(vault_id, /^vault-dev-[0-9a-f]{16}$/);
  assert.deepEqual(configuration, { data_class: "synthetic_development", accept_unsigned: false });
  assert.deepEqual(
    enrollments.map((e) => [e.submitter_type, e.tenant_id, e.source_ids.join()]),
    [
      ["service", null, ""],
      ["service", null, ""],
      ["collector", tenant("1"), "example-build-server"],
      ["collector", tenant("2"), "example-own-machine"],
    ],
  );
  assert.deepEqual(records, { [tenant("1")]: 3, [tenant("2")]: 3 });
  assert.deepEqual(said, [
    "  Northwind Labs: 60 made-up records of example-build-server",
    "  Olivia: 60 made-up records of example-own-machine",
  ]);
  // The keys of the collectors are gone, and nobody else can read any of it.
  assert.ok(!readdirSync(home).some((name) => name.startsWith("filling-")));
  assert.equal(statSync(home).mode & 0o777, 0o700);
  for (const name of ["kept.json", "accessd.pid", "accessd.log"])
    assert.equal(statSync(join(home, name)).mode & 0o777, 0o600);
  // The gateway knows it now. Everything else in its settings is as it was.
  const env = read(settings);
  assert.deepEqual(
    [env.EVIDENCE_STORE, env.EVIDENCE_VAULT_ID, env.EVIDENCE_SERVICE_ID],
    ["command", vault_id, "svc_api"],
  );
  assert.deepEqual(
    [env.EVIDENCE_RELAY_SERVICE_ID, env.EVIDENCE_KEY_FILE, env.EVIDENCE_RELAY_KEY_FILE],
    ["svc_relay", join(keys, "api.pem"), join(keys, "relay.pem")],
  );
  assert.equal(env.EVIDENCE_SOCKET, join(home, "run", "a.sock"));
  assert.ok(existsSync(env.EVIDENCE_COMMAND));
  assert.ok(
    readFileSync(settings, "utf8").startsWith("# mine\nPG_PORT=6000\nEVIDENCE_SOCKET=/"),
    "Its place in the file stays",
  );

  const before = [held(), about(), readFileSync(settings, "utf8"), vault.running()];
  const again = await called(async () =>
    assert.deepEqual(await vault.start(nobody), { made: false, started: false }),
  );
  assert.deepEqual(again, [
    "forge-accessd status",
    "forge-evidence registry show",
    "forge-evidence vault status",
  ]);
  assert.deepEqual(
    [held(), about(), readFileSync(settings, "utf8"), vault.running()],
    before,
    "The same process with the same data",
  );
});
test("after a stop it starts with what it had", async () => {
  const { home, vault, held, about } = place("again");
  await vault.start(() => organizations);
  const before = [held(), about()],
    first = vault.running();
  assert.equal(await vault.stop(), true);
  assert.equal(readFileSync(join(home, "vault", "ended"), "utf8"), "whole\n");
  assert.throws(() => process.kill(first, 0), { code: "ESRCH" });
  assert.deepEqual(
    [vault.running(), vault.state(), await vault.stop()],
    [undefined, undefined, false],
  );
  const did = await called(async () =>
    assert.deepEqual(await vault.start(nobody), { made: false, started: true }),
  );
  assert.ok(!did.some((call) => /enroll|init|ingest|pki|client/.test(call)), did.join());
  assert.notEqual(vault.running(), first);
  assert.deepEqual([held(), about()], before);
  assert.match(readFileSync(join(home, "accessd.log.1"), "utf8"), /serving/);
});
test("another source is added once, and it can be of another organization", async () => {
  const { vault, held, said } = place("more");
  await refuses(vault.add(tenant("3"), "Harbor", "ship"), /There is no vault yet/);
  await vault.start(() => organizations);
  assert.equal(await vault.add(tenant("3"), "Harbor", "ship"), true);
  assert.equal(await vault.add(tenant("3"), "Harbor", "ship"), false);
  // The same name at another organization is another source.
  assert.equal(await vault.add(tenant("1"), "Northwind Labs", "ship"), true);
  assert.deepEqual(
    [JSON.parse(held()).enrollments.length, said.length, vault.about().collectors.length],
    [6, 4, 4],
  );
  await refuses(vault.add("tnt_x", "?", "ship"), /Not an organization/);
  await refuses(vault.add(tenant("1"), "?", "two words"), /not a source/);
  assert.equal(vault.about().collectors.length, 4);
  // Cut off before the vault heard of it: written down, and no reason to refuse the rest.
  writeFileSync(broken, "forge-evidence enroll");
  try {
    await refuses(vault.add(tenant("2"), "?", "late"), /a planted failure/);
  } finally {
    rmSync(broken);
  }
  assert.deepEqual(
    vault.about().collectors.map((c) => c.records),
    [60, 60, 60, 60, 0],
  );
  assert.equal(JSON.parse(held()).enrollments.length, 6);
  await vault.stop();
  await vault.start(nobody);
  assert.equal(await vault.add(tenant("2"), "?", "late"), true);
});
test("it is used only as it was made: two services with these keys, and made-up data", async () => {
  const { vault, tell, held, settings } = place("checked");
  await vault.start(() => organizations);
  await vault.stop();
  const sound = held(),
    env = readFileSync(settings, "utf8");
  const service = (id, more) => ({
    submitter_type: "service",
    submitter_id: id,
    tenant_id: null,
    status: "active",
    source_ids: [],
    signing_key_ids: ["key-" + id],
    ...more,
  });
  const with_ = (change) => (s) => ({ ...s, enrollments: change(s.enrollments) }),
    configured = (more) => (s) => ({ ...s, configuration: { ...s.configuration, ...more } });
  for (const [change, what] of [
    [with_((all) => [...all, service("svc_third")]), /it knows 3 services/],
    [with_((all) => all.slice(1)), /it knows 1 services; .*the service api/],
    [with_(([api, ...all]) => [{ ...api, status: "revoked" }, ...all]), /the service api/],
    [
      with_(([api, relay, ...all]) => [api, { ...relay, signing_key_ids: ["other"] }, ...all]),
      /the service relay with its key/,
    ],
    [
      with_(([api, ...all]) => [{ ...api, signing_key_ids: ["key-api", "other"] }, ...all]),
      /the service api with its key/,
    ],
    [
      with_((all) => [
        ...all,
        { ...service("dev-x"), submitter_type: "collector", source_ids: ["unknown-machine"] },
      ]),
      /unknown-machine, which nobody has added/,
    ],
    // An older copy of its records looks like this.
    [with_((all) => all.slice(0, -1)), /it does not know the source \S+ any more$/],
    [configured({ vault_id: "vault-other" }), /it is another vault/],
    [configured({ data_class: "customer" }), /its data is not made up/],
    [configured({ accept_unsigned: true }), /without a signature/],
  ]) {
    tell(change);
    await refuses(vault.start(nobody), what);
    await refuses(vault.add(tenant("1"), "?", "one-more"), what);
    assert.equal(vault.running(), undefined);
    tell(() => JSON.parse(sound));
  }
  key("relay", { key_id: "key-new", public_key: "new" });
  await refuses(vault.start(nobody), /the key relay was replaced/);
  key("relay");
  assert.equal(readFileSync(settings, "utf8"), env);
  await vault.start(nobody);
  await vault.stop();
  // It cannot show that what it holds is intact.
  tell((s) => ({ ...s, state: "refusing" }));
  await refuses(vault.start(nobody), /cannot show that its records are intact/);
});
test("making it is not repeated by itself after it was cut off", async () => {
  const { home, vault, settings } = place("cut");
  writeFileSync(broken, "forge-evidence ingest");
  try {
    await refuses(
      vault.start(() => organizations),
      /^forge-evidence refused: a planted failure$/,
    );
  } finally {
    rmSync(broken);
  }
  assert.ok(!readdirSync(home).some((name) => name.startsWith("filling-")));
  await refuses(vault.start(nobody), /was cut off/);
  assert.equal(readFileSync(settings, "utf8"), mine);
  // As if the machine had stopped in the middle of it.
  mkdirSync(join(home, "filling-abc123"));
  writeFileSync(join(home, "kept.json.new"), "{");
  assert.equal(await vault.remove(), true);
  assert.deepEqual(await vault.start(() => organizations), { made: true, started: true });
});
test("settings that name another vault are not replaced", async () => {
  const other = "EVIDENCE_STORE=command\nEVIDENCE_VAULT_ID=vault-of-somebody\n";
  const { vault, settings } = place("claimed", other);
  await refuses(vault.start(nobody), /names another vault, vault-of-somebody/);
  assert.equal(vault.exists, false);
  writeFileSync(settings, mine);
  await vault.start(() => organizations);
  writeFileSync(settings, other);
  await refuses(vault.start(nobody), /names another vault/);
  await vault.remove();
  assert.equal(readFileSync(settings, "utf8"), other);
});
test("removing takes this vault and nothing else", async () => {
  const { home, vault, settings } = place("gone");
  assert.deepEqual([vault.removable(), await vault.remove()], [[], false]);
  await vault.start(() => organizations);
  const neighbour = join(dirname(home), "neighbour"),
    precious = join(folder, "precious");
  for (const path of [neighbour, precious]) {
    mkdirSync(path);
    writeFileSync(join(path, "file"), "stays");
  }
  const whole = () => readdirSync(home).sort(),
    before = whole();
  // Something that is not part of a vault, and a link in the place of a part.
  writeFileSync(join(home, "notes.txt"), "mine");
  await refuses(vault.remove(), /Nothing was removed\. .* also holds notes\.txt/);
  rmSync(join(home, "notes.txt"));
  symlinkSync(precious, join(home, "accessd.log.1"));
  await refuses(vault.remove(), /also holds accessd\.log\.1/);
  rmSync(join(home, "accessd.log.1"));
  assert.deepEqual(whole(), before);
  assert.ok(vault.running(), "A refusal does not stop it either");

  assert.deepEqual(vault.removable().at(-1), "kept.json");
  const number = vault.running();
  assert.equal(await vault.remove(), true);
  assert.throws(() => process.kill(number, 0), { code: "ESRCH" });
  assert.deepEqual(readdirSync(dirname(home)), ["neighbour"]);
  for (const path of [neighbour, precious])
    assert.equal(readFileSync(join(path, "file"), "utf8"), "stays");
  assert.equal(readdirSync(keys).length, 2);
  assert.equal(readFileSync(settings, "utf8"), mine.replace("EVIDENCE_SOCKET=\n", ""));
});
test("a folder that was not made here is left alone", async () => {
  const { home, vault } = place("foreign");
  const untouched = async (what) => {
    const files = readdirSync(home, { recursive: true }).sort();
    for (const doing of [() => vault.start(nobody), () => vault.remove()])
      await refuses(doing(), what);
    assert.deepEqual(readdirSync(home, { recursive: true }).sort(), files);
  };
  mkdirSync(join(home, "vault"), { recursive: true, mode: 0o700 });
  chmodSync(home, 0o700);
  await untouched(/was not made by/);
  writeFileSync(join(home, "kept.json"), "not JSON");
  await untouched(/was not made by/);
  rmSync(home, { recursive: true });
  // One that was made here and copied: its own description says where it belongs.
  const other = place("origin");
  await other.vault.start(() => organizations);
  await other.vault.stop();
  cpSync(other.home, home, { recursive: true });
  chmodSync(home, 0o700);
  await untouched(/was not made by/);
  rmSync(home, { recursive: true });
  symlinkSync(other.home, home);
  await untouched(/not a private folder/);
  rmSync(home);
  chmodSync(other.home, 0o755);
  await refuses(other.vault.remove(), /not a private folder/);
  chmodSync(other.home, 0o700);
  assert.ok(existsSync(join(other.home, "vault", "state.json")));
});
test("only its own process is ever ended", async () => {
  const { home, vault } = place("process");
  await vault.start(() => organizations);
  const number = vault.running();
  await vault.stop();
  // The number belongs to somebody else by now: to this test.
  for (const text of [String(process.pid), "1", "-1", "0", "", "abc"]) {
    writeFileSync(join(home, "accessd.pid"), text);
    assert.deepEqual([vault.running(), await vault.stop()], [undefined, false], text);
  }
  await vault.start(nobody);
  assert.notEqual(vault.running(), number);
  // Its number was lost, but it still serves. A second one does not start beside it.
  const lost = readFileSync(join(home, "accessd.pid"), "utf8");
  rmSync(join(home, "accessd.pid"));
  await refuses(vault.start(nobody), /Another process serves/);
  await refuses(vault.remove(), /Another process serves/);
  writeFileSync(join(home, "accessd.pid"), lost);
  assert.equal(await vault.stop(), true);
});
test("without its programs it says how to build them", async () => {
  const { home, vault, settings } = place("unbuilt");
  vault.native = join(folder, "nothing");
  await refuses(vault.start(nobody), /cmake --build --preset release/);
  assert.ok(!existsSync(home));
  assert.equal(readFileSync(settings, "utf8"), mine);
});
