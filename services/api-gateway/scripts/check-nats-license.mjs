import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkInstalled } from "./nats-license.mjs";
const policy = JSON.parse(readFileSync("../../scripts/license-policy.json", "utf8"));
const projects = JSON.parse(
  execFileSync("pnpm", ["-r", "why", "tweetnacl", "--json"], { cwd: "../..", encoding: "utf8" }),
);
checkInstalled(projects, policy);
