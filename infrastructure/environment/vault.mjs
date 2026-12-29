// An evidence vault for development that stays. It is made once, with made-up records only, and keeps what it
// has when it stops. It lives outside of the repository and belongs to one local database, because it knows
// the organizations of that database. Nothing here opens a port. See docs/setup/local-development.md.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { change, read, Stop } from "./local.mjs";

// The programs of the vault, in the folder of a native build.
const programs = {
  vault: "forge-forensics/cli/forge-evidence",
  keeper: "forge-forensics/access-service/forge-accessd",
  sender: "forge-forensics/server/forge-ingest-test-client",
  certificates: "forge-sensor/tls/forge-dev-pki",
};
// Everything that may be in its folder. Removing it takes these and nothing else.
const [marker, pid, log] = ["kept.json", "accessd.pid", "accessd.log"];
const parts = [
  "vault",
  "keystore",
  "anchors",
  "run",
  log,
  log + ".1",
  pid,
  marker + ".new",
  marker,
];
const filling = /^filling-\w+$/;
const reason = ["--reason", "Made-up data for local development"];
// The two services that may ask it, by the settings of the gateway.
const speakers = { api: "EVIDENCE_", relay: "EVIDENCE_RELAY_" };
const shape = { source: /^[A-Za-z0-9._:-]{1,128}$/, tenant: /^tnt_[0-9a-z]{26}$/ };
const written = (file) => JSON.parse(readFileSync(file, "utf8"));
const alive = (number) => {
  try {
    return process.kill(number, 0);
  } catch {
    return false;
  }
};
const there = (path) => lstatSync(path, { throwIfNoEntry: false });

export class KeptVault {
  // home: its folder. native: the folder of the programs. keys: the folder with the keys of both services.
  // settings: the file that tells the gateway about it.
  constructor({ home, native, keys, settings, say = console.log }) {
    Object.assign(this, { home, native, keys, settings, say });
    this.root = join(home, "vault");
    this.socket = join(home, "run", "a.sock");
  }
  get exists() {
    return !!there(this.home);
  }

  // Makes it if there is none, and starts it if it does not run. Whatever is there already stays as it is.
  // organizations: gives those that a new one knows from the start.
  async start(organizations, vault_id) {
    this.built();
    // The longest name that macOS allows for a socket.
    if (Buffer.byteLength(this.socket) > 103) throw new Stop(`The path ${this.socket} is too long`);
    const made = this.exists;
    // Before anything is made: another vault that somebody has set up by hand is not replaced.
    this.unclaimed(made ? this.about().vault_id : undefined);
    if (!made) await this.make(await organizations(), vault_id);
    const about = this.about();
    if (about.state !== "made")
      throw new Stop("Making the vault was cut off. Run: pnpm evidence:vault remove --yes");
    this.checked(about);
    const started = !this.running();
    if (started) await this.serve();
    await this.ready(about);
    this.connect(about);
    return { made: !made, started };
  }
  async make(organizations, vault_id = "vault-dev-" + randomBytes(8).toString("hex")) {
    mkdirSync(dirname(this.home), { recursive: true, mode: 0o700 });
    mkdirSync(this.home, { mode: 0o700 });
    const services = Object.fromEntries(
      Object.keys(speakers).map((name) => {
        const { service_id, key_id } = this.key(name);
        return [name, { service_id, key_id }];
      }),
    );
    const about = { kept_vault: 1, home: this.home, vault_id, state: "making", services };
    this.write({ ...about, collectors: [] });
    const [keystore, anchors] = ["keystore", "anchors"].map((name) => join(this.home, name));
    // Without --accept-unsigned: also the made-up records have to be signed.
    this.ask("vault", "init", "--keystore", keystore, "--anchors", anchors, [
      ...["--vault-id", vault_id, "--allow-test-keys"],
    ]);
    for (const name of Object.keys(speakers)) {
      const { service_id, public_key } = this.key(name);
      this.ask("service", "enroll", "--service", service_id, "--signing-key", public_key, [
        "--test-keys",
        ...reason,
      ]);
    }
    for (const { tenant_id, name, sources } of organizations)
      for (const source of sources) this.fill(tenant_id, name, source);
    this.write({ ...this.about(), state: "made" });
  }
  // A public half as `pnpm evidence:keys` writes it.
  key(name) {
    const key = written(join(this.keys, name + ".public.json"));
    if (key.test_only !== true) throw new Stop(`The key ${name} is not a test key`);
    return key;
  }

  // One more source of an organization, with records of its own. It may be one that is new to the vault.
  async add(tenant_id, name, source) {
    if (!this.exists) throw new Stop("There is no vault yet. Run: pnpm evidence:vault start");
    this.built();
    const about = this.about();
    this.checked(about);
    if (
      about.collectors.some((c) => c.tenant_id === tenant_id && c.source_id === source && c.records)
    )
      return false;
    this.fill(tenant_id, name, source);
    if (this.running()) await this.ready(this.about());
    return true;
  }
  // The records say about themselves that they are synthetic. Their key and their certificate are thrown
  // away at once, so nobody can ever send more in the name of this collector.
  fill(tenant_id, organization, source_id, batches = 3, records = 20) {
    if (!shape.tenant.test(tenant_id) || !shape.source.test(source_id))
      throw new Stop(`Not an organization or not a source: ${tenant_id} ${source_id}`);
    const collector_id = "dev-" + randomBytes(6).toString("hex"),
      entry = { tenant_id, organization, source_id, collector_id, records: 0 };
    // Written down first, so that nothing is in the vault that this file does not know.
    const known = (records) => {
      const about = this.about(),
        others = about.collectors.filter((c) => c.collector_id !== collector_id);
      this.write({ ...about, collectors: [...others, { ...entry, records }] });
    };
    known(0);
    const place = mkdtempSync(join(this.home, "filling-"));
    try {
      const pki = join(place, "pki");
      this.run("certificates", "--out", pki, "--collector", collector_id, "--no-negative");
      const { files, public_key } = JSON.parse(
        this.run("sender", "--signed-files", join(place, "batches"), "--collector", collector_id, [
          ...["--source", source_id, "--batches", String(batches), "--records", String(records)],
        ]),
      );
      this.ask(
        "enroll",
        "--tenant",
        tenant_id,
        "--collector",
        collector_id,
        "--source",
        source_id,
        [
          ...["--certificate", join(pki, `collector-${collector_id}.crt`)],
          ...["--signing-key", public_key, "--test-keys", ...reason],
        ],
      );
      const { batches: stored } = this.ask("ingest", "--collector", collector_id, [
        ...files.flatMap((file) => ["--file", file]),
      ]);
      if (stored.length !== batches || stored.some((b) => b.status !== "accepted"))
        throw new Stop("The vault did not take the made-up records");
    } finally {
      rmSync(place, { recursive: true, force: true });
    }
    known(batches * records);
    this.say(`  ${organization}: ${batches * records} made-up records of ${source_id}`);
  }

  // Before it serves: it is the vault that was made here, it holds made-up data, and it knows exactly the two
  // services with their keys and the sources that this file names.
  checked(about) {
    const { configuration } = this.ask("vault", "status"),
      { enrollments } = this.ask("registry", "show");
    const wrong = [];
    if (configuration.vault_id !== about.vault_id) wrong.push("it is another vault");
    if (configuration.data_class !== "synthetic_development") wrong.push("its data is not made up");
    if (configuration.accept_unsigned !== false) wrong.push("it takes records without a signature");
    const services = enrollments.filter((e) => e.submitter_type === "service"),
      wanted = Object.entries(about.services);
    if (services.length !== wanted.length) wrong.push(`it knows ${services.length} services`);
    for (const [name, { service_id, key_id }] of wanted) {
      const known = services.find((e) => e.submitter_id === service_id);
      if (known?.status !== "active" || known.signing_key_ids.join() !== key_id)
        wrong.push(`it does not know the service ${name} with its key`);
      if (this.key(name).key_id !== key_id) wrong.push(`the key ${name} was replaced`);
    }
    const collectors = enrollments.filter((e) => e.submitter_type !== "service");
    for (const e of collectors) {
      const known = about.collectors.find((c) => c.collector_id === e.submitter_id);
      if (known?.tenant_id !== e.tenant_id || e.source_ids.join() !== known.source_id)
        wrong.push(`it knows the source ${e.source_ids.join(", ")}, which nobody has added here`);
    }
    // Without records it may be missing: it is written down before the vault hears of it.
    for (const { collector_id, source_id, records } of about.collectors)
      if (records && !collectors.some((e) => e.submitter_id === collector_id))
        wrong.push(`it does not know the source ${source_id} any more`);
    if (wrong.length) throw new Stop(`The vault in ${this.home} is not used: ${wrong.join("; ")}`);
  }

  // Its process, if it runs. A number in a file can belong to any other program by now.
  running() {
    const file = join(this.home, pid);
    if (!existsSync(file)) return;
    const number = Number(readFileSync(file, "utf8"));
    if (!Number.isSafeInteger(number) || number < 2) return;
    const { stdout } = spawnSync("ps", ["-ww", "-o", "command=", "-p", String(number)], {
      encoding: "utf8",
    });
    return stdout.includes(` serve --root ${this.root} --socket `) ? number : undefined;
  }
  async serve() {
    this.alone();
    const file = join(this.home, log);
    if (existsSync(file)) renameSync(file, file + ".1");
    mkdirSync(join(this.home, "run"), { recursive: true, mode: 0o700 });
    const out = openSync(file, "a", 0o600);
    // It goes on when this program ends, and gets nothing of its environment.
    const child = spawn(
      this.program("keeper"),
      ["serve", "--root", this.root, "--socket", this.socket],
      { detached: true, stdio: ["ignore", out, out], env: {} },
    );
    closeSync(out);
    await new Promise((resolve, reject) => child.once("spawn", resolve).once("error", reject));
    writeFileSync(join(this.home, pid), child.pid + "\n", { mode: 0o600 });
    child.unref();
  }
  // Somebody has started it by hand, or its number was lost.
  alone() {
    if (this.state()) throw new Stop(`Another process serves ${this.root}. End it first`);
  }
  // What it says about itself. Nothing: nobody listens.
  state() {
    if (!existsSync(this.program("keeper"))) return;
    const { stdout } = spawnSync(this.program("keeper"), ["status", "--socket", this.socket], {
      encoding: "utf8",
      env: {},
    });
    return stdout.trim() ? JSON.parse(stdout) : undefined;
  }
  // Until it has verified everything it holds.
  async ready({ vault_id, collectors }, patience = 120_000) {
    const wanted = [...new Set(collectors.filter((c) => c.records).map((c) => c.tenant_id))];
    for (const end = Date.now() + patience; ; await delay(100)) {
      const now = this.state(),
        word = (id) => now?.tenants.find((t) => t.tenant_id === id)?.state;
      if (now && now.vault_id !== vault_id) throw new Stop("Another vault answers on this socket");
      const refused = wanted.filter((id) => word(id) === "refusing");
      if (now?.state === "refusing" || refused.length)
        throw new Stop(`The vault cannot show that its records are intact. Look at ${this.log}`);
      if (now?.state === "ready" && wanted.every((id) => word(id) === "ready")) return;
      if (!this.running()) throw new Stop(`The vault has ended by itself. Look at ${this.log}`);
      if (Date.now() > end) throw new Stop(`The vault is not ready yet. Look at ${this.log}`);
    }
  }
  get log() {
    return join(this.home, log);
  }
  // Asks it to end, and waits. It is never ended by force.
  async stop(patience = 60_000) {
    const number = this.running();
    if (!number) return false;
    process.kill(number, "SIGTERM");
    // Until the process is gone. While it ends, its command cannot be read any more, but it still may write.
    for (const end = Date.now() + patience; alive(number); await delay(50))
      if (Date.now() > end) throw new Stop(`The vault (process ${number}) does not end`);
    rmSync(join(this.home, pid), { force: true });
    return true;
  }

  // Tells the gateway about it, through its own settings. Whoever has set up another vault keeps it.
  unclaimed(vault_id) {
    const { EVIDENCE_STORE: store, EVIDENCE_VAULT_ID: named } = read(this.settings) ?? {};
    if (store === "command" && named && named !== vault_id)
      throw new Stop(
        `${basename(this.settings)} names another vault, ${named}. Nothing was changed`,
      );
  }
  connect({ vault_id, services }) {
    this.unclaimed(vault_id);
    change(this.settings, {
      EVIDENCE_STORE: "command",
      EVIDENCE_COMMAND: this.program("keeper"),
      EVIDENCE_SOCKET: this.socket,
      EVIDENCE_VAULT_ID: vault_id,
      ...Object.fromEntries(
        Object.entries(speakers).flatMap(([name, prefix]) => [
          [prefix + "SERVICE_ID", services[name].service_id],
          [prefix + "KEY_FILE", join(this.keys, name + ".pem")],
        ]),
      ),
    });
  }
  disconnect({ vault_id }) {
    const settings = read(this.settings);
    if (settings?.EVIDENCE_VAULT_ID !== vault_id) return;
    const names = ["COMMAND", "SOCKET", "VAULT_ID"].map((name) => "EVIDENCE_" + name);
    for (const prefix of Object.values(speakers))
      names.push(prefix + "SERVICE_ID", prefix + "KEY_FILE");
    change(this.settings, {
      ...Object.fromEntries(["EVIDENCE_STORE", ...names].map((name) => [name, undefined])),
    });
  }

  // The names of what removing takes, or a refusal. The folder has to be the one that was made here, and
  // there must be nothing in it that does not belong to a vault. Its own description comes last, so that a
  // removal that was cut off can be repeated.
  removable() {
    if (!this.exists) return [];
    this.about();
    const names = readdirSync(this.home),
      strange = names.filter((name) => !parts.includes(name) && !filling.test(name)),
      links = names.filter((name) => there(join(this.home, name)).isSymbolicLink());
    if (strange.length || links.length)
      throw new Stop(
        `Nothing was removed. ${this.home} also holds ${[...strange, ...links].join(", ")}`,
      );
    return [...names.filter((name) => name !== marker), marker];
  }
  async remove() {
    const names = this.removable();
    if (!names.length) return false;
    await this.stop();
    this.alone();
    this.disconnect(this.about());
    for (const name of names) rmSync(join(this.home, name), { recursive: true, force: true });
    // Fails if something new has come meanwhile, and leaves that where it is.
    rmdirSync(this.home);
    return true;
  }

  // Its own description. A folder without one was not made here, and one that was copied or moved says
  // another place.
  about() {
    const folder = there(this.home);
    if (!folder.isDirectory() || folder.uid !== process.getuid() || folder.mode & 0o077)
      throw new Stop(`${this.home} is not a private folder of yours. Nothing was changed`);
    const file = join(this.home, marker);
    let about;
    try {
      about = there(file)?.isFile() ? written(file) : undefined;
    } catch {
      about = undefined;
    }
    if (about?.kept_vault !== 1 || about.home !== this.home)
      throw new Stop(`${this.home} was not made by pnpm evidence:vault. Nothing was changed`);
    return about;
  }
  write(about) {
    const file = join(this.home, marker);
    writeFileSync(file + ".new", JSON.stringify(about, undefined, 2) + "\n", { mode: 0o600 });
    renameSync(file + ".new", file);
  }
  program(name) {
    return join(this.native, programs[name]);
  }
  built() {
    const missing = Object.keys(programs).filter((name) => !existsSync(this.program(name)));
    if (missing.length)
      throw new Stop(
        `The programs of the vault are not in ${this.native}. Build them once:\n` +
          "  cmake --preset release\n" +
          "  cmake --build --preset release --parallel 2 --target forge_evidence forge_accessd" +
          " forge_dev_pki forge_ingest_test_client",
      );
  }
  run(name, ...args) {
    const { status, stdout, stderr, error } = spawnSync(this.program(name), args.flat(), {
      encoding: "utf8",
      env: {},
      maxBuffer: 64 * 1024 * 1024,
    });
    if (error) throw error;
    if (status !== 0)
      throw new Stop(`${basename(programs[name])} refused: ${stderr.trim().split("\n")[0]}`);
    return stdout;
  }
  // A command of the vault's own command line.
  ask(...args) {
    const words = args.flat(),
      at = words.findIndex((word) => word.startsWith("--")),
      command = at < 0 ? words : words.slice(0, at);
    return JSON.parse(
      this.run("vault", ...command, "--root", this.root, ...words.slice(command.length)),
    );
  }
}
