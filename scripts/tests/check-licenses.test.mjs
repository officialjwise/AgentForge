// Tests for scripts/check-licenses.mjs (FR-SEC-004). Run with:
//   node --test scripts/tests/check-licenses.test.mjs
// Every case writes a synthetic policy and inventory to a fresh temporary directory, runs the
// checker as a child process and checks its exit status and output.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "..", "check-licenses.mjs");
const root = mkdtempSync(join(tmpdir(), "check-licenses-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

let counter = 0;
function workdir() {
  counter += 1;
  const dir = join(root, String(counter));
  mkdirSync(dir);
  return dir;
}

const basePolicy = {
  allowed: ["MIT", "Apache-2.0", "BSD-3-Clause", "ISC"],
  exceptions: [],
  native: { gtest: "BSD-3-Clause", "nlohmann-json": "MIT" },
};

function run({ policy = basePolicy, inventory, spdx, args } = {}) {
  const dir = workdir();
  const policyPath = join(dir, "policy.json");
  writeFileSync(policyPath, JSON.stringify(policy));
  const argv = ["--policy", policyPath];
  if (inventory !== undefined) {
    const inventoryPath = join(dir, "inventory.json");
    writeFileSync(
      inventoryPath,
      typeof inventory === "string" ? inventory : JSON.stringify(inventory),
    );
    argv.push("--pnpm", inventoryPath);
  }
  if (spdx !== undefined) {
    const installed = join(dir, "vcpkg_installed");
    for (const [port, license] of Object.entries(spdx)) {
      const share = join(installed, "arm64-linux", "share", port);
      mkdirSync(share, { recursive: true });
      writeFileSync(
        join(share, "vcpkg.spdx.json"),
        JSON.stringify({
          spdxVersion: "SPDX-2.3",
          packages: [{ name: port, versionInfo: "1.0.0", licenseConcluded: license }],
        }),
      );
    }
    argv.push("--vcpkg-installed", installed);
  }
  const result = spawnSync(process.execPath, [script, ...(args ?? argv)], { encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const pkg = (name, license, version = "1.0.0") => ({ name, versions: [version], license });
const inventoryOf = (...packages) => {
  const groups = {};
  for (const entry of packages) (groups[entry.license] ??= []).push(entry);
  return groups;
};

describe("check-licenses", () => {
  it("passes an inventory of allowed licenses", () => {
    const result = run({
      inventory: inventoryOf(pkg("left-pad", "MIT"), pkg("typescript", "Apache-2.0")),
    });
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /allowed: 2/);
  });

  it("fails on a license that is neither allowed nor excepted, naming the package", () => {
    const result = run({
      inventory: inventoryOf(pkg("left-pad", "MIT"), pkg("copyleft-lib", "GPL-3.0-only", "2.1.0")),
    });
    assert.equal(result.status, 1, result.output);
    assert.match(
      result.output,
      /FAIL copyleft-lib@2\.1\.0 \[pnpm\] GPL-3\.0-only: not in the allowed list/,
    );
  });

  it("fails on unknown and missing licenses, even with an exception for them", () => {
    for (const license of ["Unknown", "UNLICENSED", "SEE LICENSE IN LICENSE.md", ""]) {
      const result = run({ inventory: { group: [pkg("mystery", license)] } });
      assert.equal(result.status, 1, `${license}: ${result.output}`);
      assert.match(result.output, /unknown or missing license/, license);
    }
    const policy = {
      ...basePolicy,
      exceptions: [
        {
          packages: ["mystery"],
          license: "Unknown",
          status: "approved",
          approved_by: "x",
          approved_on: "y",
        },
      ],
    };
    assert.equal(run({ policy, inventory: { Unknown: [pkg("mystery", "Unknown")] } }).status, 70);
  });

  it("fails while an exception awaits owner approval and passes once it is approved", () => {
    const exception = {
      packages: ["axe-core"],
      license: "MPL-2.0",
      status: "pending_owner_approval",
    };
    const inventory = inventoryOf(pkg("axe-core", "MPL-2.0"));
    const pending = run({ policy: { ...basePolicy, exceptions: [exception] }, inventory });
    assert.equal(pending.status, 1, pending.output);
    assert.match(pending.output, /awaiting owner approval/);
    const approved = {
      ...exception,
      status: "approved",
      approved_by: "Owner",
      approved_on: "2026-12-07",
    };
    const passed = run({ policy: { ...basePolicy, exceptions: [approved] }, inventory });
    assert.equal(passed.status, 0, passed.output);
    assert.match(passed.output, /approved exception: 1/);
  });

  it("fails on a rejected exception", () => {
    const exception = { packages: ["axe-core"], license: "MPL-2.0", status: "rejected" };
    const result = run({
      policy: { ...basePolicy, exceptions: [exception] },
      inventory: inventoryOf(pkg("axe-core", "MPL-2.0")),
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /rejected by the owner/);
  });

  it("applies an exception only to the license it names and to matching names", () => {
    const exception = {
      packages: ["lightningcss", "lightningcss-*"],
      license: "MPL-2.0",
      status: "approved",
      approved_by: "Owner",
      approved_on: "2026-12-07",
    };
    const policy = { ...basePolicy, exceptions: [exception] };
    assert.equal(
      run({ policy, inventory: inventoryOf(pkg("lightningcss-linux-x64-gnu", "MPL-2.0")) }).status,
      0,
    );
    const relicensed = run({
      policy,
      inventory: inventoryOf(pkg("lightningcss", "LGPL-3.0-or-later")),
    });
    assert.equal(relicensed.status, 1, relicensed.output);
    assert.equal(
      run({ policy, inventory: inventoryOf(pkg("lightningcss2", "MPL-2.0")) }).status,
      1,
    );
  });

  it("evaluates SPDX expressions with OR, AND, parentheses and WITH", () => {
    const cases = [
      ["(MIT OR GPL-3.0-only)", 0],
      ["MIT AND ISC", 0],
      ["MIT AND GPL-3.0-only", 1],
      ["(MIT OR Apache-2.0) AND BSD-3-Clause", 0],
      ["Apache-2.0 WITH LLVM-exception", 1],
      ["MIT OR", 1],
    ];
    for (const [license, expected] of cases) {
      const result = run({ inventory: { group: [pkg("expr", license)] } });
      assert.equal(result.status, expected, `${license}: ${result.output}`);
    }
  });

  it("checks native ports against the policy's native map", () => {
    assert.equal(run({ spdx: { gtest: "BSD-3-Clause", "nlohmann-json": "MIT" } }).status, 0);
    const changed = run({ spdx: { gtest: "GPL-2.0-only" } });
    assert.equal(changed.status, 1, changed.output);
    assert.match(changed.output, /license differs from the policy/);
    const unlisted = run({ spdx: { zlib: "Zlib" } });
    assert.equal(unlisted.status, 1, unlisted.output);
    assert.match(unlisted.output, /missing from the policy's 'native' map/);
    assert.equal(run({ spdx: { gtest: "NOASSERTION" } }).status, 1);
  });

  it("rejects usage errors with 64 and bad input with 70", () => {
    assert.equal(run({ args: [] }).status, 64);
    assert.equal(run({ args: ["--pnpm"] }).status, 64);
    assert.equal(run({ args: ["--frobnicate"] }).status, 64);
    assert.equal(run({ args: ["--pnpm", join(root, "does-not-exist.json")] }).status, 70);
    assert.equal(run({ inventory: "{ not json" }).status, 70);
    assert.equal(run({ inventory: { MIT: "not a list" } }).status, 70);
    const approvedWithoutApprover = {
      ...basePolicy,
      exceptions: [
        { packages: ["axe-core"], license: "MPL-2.0", status: "approved", approved_by: "Owner" },
      ],
    };
    assert.equal(
      run({ policy: approvedWithoutApprover, inventory: inventoryOf(pkg("axe-core", "MPL-2.0")) })
        .status,
      70,
    );
  });

  it("validates the repository policy file", () => {
    const result = spawnSync(process.execPath, [script, "--pnpm", join(root, "missing.json")], {
      encoding: "utf8",
    });
    // The repository policy loads (a policy error would name the policy); only the input is missing.
    assert.equal(result.status, 70);
    assert.match(result.stderr, /cannot read the pnpm inventory/);
  });
});
