// Optional local viewer. Creates no account in the application.
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
const cwd = fileURLToPath(new URL("../../", import.meta.url));
const compose = ["compose", "--env-file", ".env", "-f", "infrastructure/docker/compose.dev.yaml"];
const local = execFileSync(
  "docker",
  ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
  { encoding: "utf8" },
).trim();
if (!local.startsWith("unix://") || process.env.DOCKER_HOST)
  throw Error("Local Docker socket required");
const key = () => randomBytes(32).toString("hex");
const options = { flag: "wx", mode: 0o600 };
if (!existsSync(cwd + ".env.pgadmin")) {
  writeFileSync(
    cwd + ".env.pgadmin",
    [
      "PGADMIN_DEFAULT_EMAIL=viewer@agentforge.example.com",
      "PGADMIN_DEFAULT_PASSWORD=" + key(),
      "PG_VIEWER_PASSWORD=" + key(),
      "PGADMIN_PORT=55050",
      "",
    ].join("\n"),
    options,
  );
}
const { PG_VIEWER_PASSWORD: pass } = parseEnv(readFileSync(cwd + ".env.pgadmin", "utf8"));
if (!/^[0-9a-f]{64}$/.test(pass ?? "")) throw Error("Invalid local viewer password");
if (!existsSync(cwd + ".env.pgpass"))
  writeFileSync(cwd + ".env.pgpass", "postgres:5432:agentforge:af_viewer:" + pass + "\n", options);
// Only the local synthetic cluster gets this role. Keep FORCE RLS and pick one tenant.
const sql = String.raw`
BEGIN;
SELECT NOT EXISTS (SELECT FROM pg_roles WHERE rolname='af_viewer') AS new_role \gset
\if :new_role
CREATE ROLE af_viewer LOGIN PASSWORD '${pass}';
ALTER ROLE af_viewer SET default_transaction_read_only=on;
GRANT CONNECT ON DATABASE agentforge TO af_viewer;
GRANT USAGE ON SCHEMA control TO af_viewer;
GRANT EXECUTE ON FUNCTION control.scope() TO af_viewer;
GRANT SELECT ON control.tenants,control.outbox_events,control.audit_events,control.inbox_processed,control.migrations TO af_viewer;
CREATE POLICY inspect ON control.tenants FOR SELECT TO af_viewer USING (id=control.scope());
CREATE POLICY inspect ON control.outbox_events FOR SELECT TO af_viewer USING (tenant_id=control.scope());
CREATE POLICY inspect ON control.audit_events FOR SELECT TO af_viewer USING (tenant_id=control.scope());
CREATE POLICY inspect ON control.inbox_processed FOR SELECT TO af_viewer USING (tenant_id=control.scope());
\endif
SELECT format('ALTER ROLE af_viewer IN DATABASE agentforge SET app.tenant_id=%L',id)
 FROM control.tenants ORDER BY (slug LIKE 'tenant-alpha-%') DESC,created_at DESC LIMIT 1 \gexec
COMMIT;
`;
try {
  execFileSync(
    "docker",
    [
      ...compose,
      "exec",
      "-T",
      "postgres",
      "psql",
      "-Xq",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      "agentforge",
    ],
    { cwd, input: sql, stdio: ["pipe", "ignore", "pipe"] },
  );
} catch {
  throw Error("Viewer setup failed. Check the local cluster and migrations.");
}
execFileSync(
  "docker",
  [
    ...compose,
    "--env-file",
    ".env.pgadmin",
    "-f",
    "infrastructure/docker/compose.pgadmin.yaml",
    "up",
    "-d",
    "--pull",
    "never",
    "pgadmin",
  ],
  { cwd, stdio: "inherit" },
);
