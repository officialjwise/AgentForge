import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  findIncompatibilities,
  isJsonObject,
  stripAnnotations,
  type Json,
  type JsonObject,
} from "./support/schema-compat";

// Contract drift check (NFR-EVD-001; docs/api/conventions.md section 4.4).
//
// Every schema file schemas/<area>/<contract>.v<major>.schema.json is compared with the snapshots
// of its released versions in schemas/<area>/released/<contract>.v<major>.<minor>.schema.json.
// A snapshot is a verbatim copy of the schema as merged, and it never changes afterwards: its
// canonical SHA-256 is pinned below, so replacing one takes a deliberate, reviewable edit here.
//
// - Additive change (a new optional field): add the next minor snapshot and its pin.
// - Breaking change (anything else that is not an annotation): a new major schema file with its
//   own x.0 snapshot; the old major stays published in parallel.
const PINNED_RELEASES: Readonly<Record<string, string>> = {
  "evidence/released/anchor-receipt.v1.0.schema.json":
    "e3f1fc4f0bc218995fa6d1869da0adb0e1dee06bda267c59f61f1d6300968296",
  "evidence/released/batch-manifest.v1.0.schema.json":
    "d4c4402e7423b41e2cc8ae63cab163caad6a4c3b23bc571410f526b0255da62d",
  "evidence/released/checkpoint.v1.0.schema.json":
    "730d610a98c80884f5023d09120e7f878f904ad6e3c7b27855ebd8df0210e60a",
  "evidence/released/custody-record.v1.0.schema.json":
    "7725b533052ea0db9d0f5bc2941f3d429407b4600d3ee471d1340a1c235799dd",
  "evidence/released/elided-entry.v1.0.schema.json":
    "b6a5404bdbb675c41613f4aafec24ca3f198bc5f27e8334f9375d347f3a82eba",
  "evidence/released/enrollment-record.v1.0.schema.json":
    "efdad81e36869ae2d3392ccf2b9330006a0684d5ce4aa639ed02446055e592de",
  "evidence/released/envelope.v1.0.schema.json":
    "f8afc141111f0a072faf67c349c8413e72613f87b2ba9498cf4684f3761f3437",
  "evidence/released/export-manifest.v1.0.schema.json":
    "f22f15db45e31517be478da06ba883f0a37d734e5b7a21415f374d4678fb9d59",
  "evidence/released/export-manifest.v1.1.schema.json":
    "c7d813d31c1261ed6ddce7ccc5982491f0228203d4825458eba05f37eedd2918",
  "evidence/released/export-manifest.v1.2.schema.json":
    "9c17327eb277eb35ec37650bd9df28f3d30419b8d708a8e3a14674de06dd3174",
  "evidence/released/export-proof.v1.0.schema.json":
    "94f2b45fa7f8cb1bf02e5d3eac369639b1de7289ab4b91492b680660ed6b617f",
  "evidence/released/inclusion-proof.v1.0.schema.json":
    "1a138847a048ee2a16414dacbe11fb8ee1cb3340c6fe6c5ed3ad6ba082d8ec4c",
  "evidence/released/key-record.v1.0.schema.json":
    "d6d1328f4709136dd403905e086b4087c00e8952782a03ca37d566fdb91e4f2c",
  "evidence/released/ledger-entry.v1.0.schema.json":
    "f7219be2b1ab1e1e28547888ae74dbaf7b6db71f9d12766482982f386168f0bd",
  "evidence/released/provenance-graph.v1.0.schema.json":
    "dd41ee73dcd8ef4f01e448d85fe8478737c41fb6cedd77c3562eb4be63c34d63",
  "evidence/released/registry-event.v1.0.schema.json":
    "e0b9510b9c076f60a4231f7bdd6349d4463860bb72a01ff9b26502b953b2b988",
  "evidence/released/rejection-record.v1.0.schema.json":
    "52c9428ee2485d505232eccea4829264c3a7c9a59188b3db7f99da676292f8aa",
  "evidence/released/retention-policy.v1.0.schema.json":
    "69a113444fd3fd53ba42cd3e9a0d53a514a4342d2ad2989e404247fe7625b493",
  "evidence/released/service-key-record.v1.0.schema.json":
    "9afecbdee41f7ed90c04a9494e97252eb77b2d3749993658cb1f8cbf8f36df5d",
  "evidence/released/source-record.v1.0.schema.json":
    "d2d424475db78fc53be274e77be151805dd95edf9bceb760a2212043396f4d0c",
  "evidence/released/timeline.v1.0.schema.json":
    "f68087befaee13bc42a1ff6193febd5e6ce1dd21fcc7c7326ae46aecfdb700e7",
  "evidence/released/trust.v1.0.schema.json":
    "c3c14fd40cede77e0773d650aff5983e4b0021a9706994d5b396e82f55e86ea1",
  "evidence/released/verification-report.v1.0.schema.json":
    "37a57e3cdf61f54f9c5e7408e3664c54f40a28030b8fc264eef747e61bcde808",
  "evidence-access/released/access-request.v1.0.schema.json":
    "19bc71650ba9d5357a18855d6e81591da90792c1182bc0711badbde2bc4e7bfc",
  "evidence-access/released/access-request.v1.1.schema.json":
    "1b3aea9af7cd2ea04e70461410bd3721957bfe950db0b7c2d55737e22ae53266",
  "evidence-access/released/access-response.v1.0.schema.json":
    "8ccc8224d05b81a8e36ca199628d09ecb60a7babf4645d0ded364304cd163e8a",
  "evidence-access/released/access-response.v1.1.schema.json":
    "faf81d91952b4e6638ad17275339381d8787e7c95936b433a23a79c0b4c7fd7a",
  "evidence-access/released/case-scope.v1.0.schema.json":
    "13f2df5b018cce69bb988fab206ae6774fe1f0cd2be1fc089c705e4798f2e8e6",
  "sensor/released/health.v1.0.schema.json":
    "cdbb61a5e6adc630f04b9f7da9e2490c4f55b0223421c365cfff9f49c93e623b",
  "sensor/released/health.v1.1.schema.json":
    "8efb2a51ab7c0a2bdbe12a12cbc848b545c11403772f1ac20ce888666470366f",
  "sensor/released/health.v1.2.schema.json":
    "8f3009d3528efbec468194573e906d2d90bbd19c804baa8bdb1d73216d66caf9",
  "sensor/released/health.v1.3.schema.json":
    "035ce70d241b6dd0c0790420f9905ac41843b8b3debab9d3bad4b243457cea08",
  "sensor/released/lifecycle-event.v1.0.schema.json":
    "bd996210a515c0e143974d4a1bc656032653c8a820cfcc6c620a20dde8791a9b",
  "sensor/released/capability-report.v1.0.schema.json":
    "c4b94c8105da68d9622614d78ca78cb22d6169664e4063d97d3a0591d6c8ebeb",
  "sensor/released/capability-report.v1.1.schema.json":
    "b4bdec73bd24f6265152b5142646434eefdfaf38952c512bfb0f50d03db5aab1",
  "sensor/released/process-event.v1.0.schema.json":
    "12abdd41f5d4516a3ac05e20e69c12cfa5eb41e1388a83b5d16b8f62a3c94aae",
  "sensor/released/process-event.v1.1.schema.json":
    "1289e47d350dc2c9852f1864bf84400e78569036a1ffb7e1f43ac0ae0e608dda",
  "sensor/released/process-event.v1.2.schema.json":
    "74ee20865a442210d4c0f4ac208a794b883657ae3b8b9a423dac26111053f6ec",
  "sensor/released/file-event.v1.0.schema.json":
    "341d848bbeba0ddeaa8b3271a51cb6ed7fd5cd338f76866572bfd17c3e2de352",
  "sensor/released/file-event.v1.1.schema.json":
    "dbfb9d558feb2a8d1b7f798a21bb34a519262f76f20d5d6b9d44b18b7cd7be15",
  "sensor/released/network-event.v1.0.schema.json":
    "fdea27fa7704b35b76503219baafe20de3d915b6cbfcde0b811070fa9045ad76",
  "sensor/released/network-event.v1.1.schema.json":
    "64714b224805cb62815c0b1ccee247ed4b7ef91af51985eca21d72f31708acda",
  "sensor/released/redaction-policy.v1.0.schema.json":
    "6ff75a415a95bf7ca3bf78f94044a8288df1a4c9a4c294e6d4e75e23b82912a7",
  "sensor/released/workload-registry.v1.0.schema.json":
    "8f812b2dccd338f50ea5532277eff440f27d6c6fd5a58a06e13fbfdddd5d0fba",
  "transport/released/ack.v1.0.schema.json":
    "f74227d32c0bfc2085f2db54eb874f191ce0aaf9195f2d9c8b7ff24f5d41f764",
  "transport/released/batch.v1.0.schema.json":
    "7c42d8aa5308226c609fac9898254604a89515bbb805d70383e444379f8096eb",
  "transport/released/error.v1.0.schema.json":
    "471a486a70cd2986e1fdc14555df64bb301d7b87c2c1610ed49ba322d3a98889",
  "transport/released/heartbeat.v1.0.schema.json":
    "3918086bea4e348b782683c5fea53d0e8976f2ab642115d3f1cb5437721b028f",
  "transport/released/hello-ack.v1.0.schema.json":
    "dc14c14dd576fa53f170fa1993a8b3103b783241343fbd2532c836e8f0303b61",
  "transport/released/hello.v1.0.schema.json":
    "3cf9115cd2d79f0225cf01382adb3e899da59bec91dc3547cd896bf04ab31feb",
};

const schemasDir = fileURLToPath(new URL("../schemas", import.meta.url));
const CURRENT_FILE = /^(?<contract>[a-z0-9-]+)\.v(?<major>[1-9][0-9]*)\.schema\.json$/;
const RELEASED_FILE =
  /^(?<contract>[a-z0-9-]+)\.v(?<major>[1-9][0-9]*)\.(?<minor>0|[1-9][0-9]*)\.schema\.json$/;

interface SchemaFile {
  area: string;
  contract: string;
  major: number;
  path: string;
}

interface ReleasedFile extends SchemaFile {
  minor: number;
  relativePath: string;
}

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, "utf8")) as Json;
}

function canonicalSha256(value: Json): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

function areas(): string[] {
  return readdirSync(schemasDir)
    .filter((name) => statSync(join(schemasDir, name)).isDirectory())
    .sort();
}

function currentSchemas(): SchemaFile[] {
  return areas().flatMap((area) =>
    readdirSync(join(schemasDir, area))
      .sort()
      .flatMap((name) => {
        const groups = CURRENT_FILE.exec(name)?.groups;
        if (groups?.contract === undefined || groups.major === undefined) {
          return [];
        }
        return [
          {
            area,
            contract: groups.contract,
            major: Number(groups.major),
            path: join(schemasDir, area, name),
          },
        ];
      }),
  );
}

function releasedSchemas(): ReleasedFile[] {
  return areas().flatMap((area) => {
    const dir = join(schemasDir, area, "released");
    if (!existsSync(dir)) {
      return [];
    }
    return readdirSync(dir).flatMap((name) => {
      const groups = RELEASED_FILE.exec(name)?.groups;
      if (
        groups?.contract === undefined ||
        groups.major === undefined ||
        groups.minor === undefined
      ) {
        throw new Error(`Unexpected file in ${area}/released: ${name}`);
      }
      return [
        {
          area,
          contract: groups.contract,
          major: Number(groups.major),
          minor: Number(groups.minor),
          path: join(dir, name),
          relativePath: `${area}/released/${name}`,
        },
      ];
    });
  });
}

function releasesOf(schema: SchemaFile): ReleasedFile[] {
  return releasedSchemas()
    .filter(
      (release) =>
        release.area === schema.area &&
        release.contract === schema.contract &&
        release.major === schema.major,
    )
    .sort((left, right) => left.minor - right.minor);
}

describe("released contract snapshots (NFR-EVD-001)", () => {
  it("finds the schema files to check", () => {
    expect(
      currentSchemas().map((schema) => `${schema.area}/${schema.contract}.v${schema.major}`),
    ).toEqual([
      "evidence/anchor-receipt.v1",
      "evidence/batch-manifest.v1",
      "evidence/checkpoint.v1",
      "evidence/custody-record.v1",
      "evidence/elided-entry.v1",
      "evidence/enrollment-record.v1",
      "evidence/envelope.v1",
      "evidence/export-manifest.v1",
      "evidence/export-proof.v1",
      "evidence/inclusion-proof.v1",
      "evidence/key-record.v1",
      "evidence/ledger-entry.v1",
      "evidence/provenance-graph.v1",
      "evidence/registry-event.v1",
      "evidence/rejection-record.v1",
      "evidence/retention-policy.v1",
      "evidence/service-key-record.v1",
      "evidence/source-record.v1",
      "evidence/timeline.v1",
      "evidence/trust.v1",
      "evidence/verification-report.v1",
      "evidence-access/access-request.v1",
      "evidence-access/access-response.v1",
      "evidence-access/case-scope.v1",
      "sensor/capability-report.v1",
      "sensor/file-event.v1",
      "sensor/health.v1",
      "sensor/lifecycle-event.v1",
      "sensor/network-event.v1",
      "sensor/process-event.v1",
      "sensor/redaction-policy.v1",
      "sensor/workload-registry.v1",
      "transport/ack.v1",
      "transport/batch.v1",
      "transport/error.v1",
      "transport/heartbeat.v1",
      "transport/hello-ack.v1",
      "transport/hello.v1",
    ]);
  });

  it("pins every released snapshot, and none has changed", () => {
    const released = releasedSchemas().map((release) => release.relativePath);
    expect(released.sort()).toEqual(Object.keys(PINNED_RELEASES).sort());
    for (const release of releasedSchemas()) {
      expect(canonicalSha256(readJson(release.path)), release.relativePath).toBe(
        PINNED_RELEASES[release.relativePath],
      );
    }
  });

  it("has releases for every schema, numbered from minor 0 without gaps", () => {
    for (const schema of currentSchemas()) {
      const minors = releasesOf(schema).map((release) => release.minor);
      expect(
        minors.length,
        `${schema.contract}.v${schema.major} has no released snapshot`,
      ).toBeGreaterThan(0);
      expect(minors).toEqual(minors.map((_, index) => index));
    }
  });

  it("keeps each release compatible with the one before it", () => {
    for (const schema of currentSchemas()) {
      const releases = releasesOf(schema);
      for (let index = 1; index < releases.length; index += 1) {
        const before = releases[index - 1] as ReleasedFile;
        const after = releases[index] as ReleasedFile;
        expect(
          findIncompatibilities(readJson(before.path), readJson(after.path)),
          `${before.relativePath} -> ${after.relativePath}`,
        ).toEqual([]);
      }
    }
  });

  it("matches the newest release of its major version, apart from annotations", () => {
    for (const schema of currentSchemas()) {
      const newest = releasesOf(schema).at(-1);
      expect(newest).toBeDefined();
      if (newest === undefined) {
        continue;
      }
      const current = readJson(schema.path);
      const released = readJson(newest.path);
      // An incompatible change fails here first, with the reasons.
      expect(
        findIncompatibilities(released, current),
        `${schema.contract} against ${newest.relativePath}`,
      ).toEqual([]);
      // A compatible change still needs a new minor snapshot.
      expect(
        canonicalJson(stripAnnotations(current)),
        `${schema.contract} changed: add the next minor snapshot in ${schema.area}/released/`,
      ).toBe(canonicalJson(stripAnnotations(released)));
    }
  });

  it("names its major version in $id and accepts its newest release in schema_version", () => {
    for (const schema of currentSchemas()) {
      const current = readJson(schema.path);
      const newest = releasesOf(schema).at(-1);
      expect(isJsonObject(current)).toBe(true);
      if (!isJsonObject(current) || newest === undefined) {
        continue;
      }
      expect(current.$id).toMatch(new RegExp(`:v${schema.major}$`));
      // Transport messages carry no schema_version: the version is negotiated once per session in
      // HELLO and HELLO_ACK (protocol_version), so only those two name it. Evidence objects other
      // than the envelope carry a format version const (record_version, manifest_version, ...)
      // inside the hashed or signed document, so only the envelope names schema_version. The
      // documents of the evidence access interface do the same.
      const versionField = schema.area === "transport" ? "protocol_version" : "schema_version";
      if (
        ["transport", "evidence", "evidence-access"].includes(schema.area) &&
        !(versionField in objectAt(current, "properties"))
      ) {
        continue;
      }
      const pattern = objectAt(current, "properties", versionField).pattern;
      expect(typeof pattern).toBe("string");
      expect(new RegExp(String(pattern)).test(`${schema.major}.${newest.minor}`)).toBe(true);
    }
  });
});

function objectAt(value: Json, ...path: (string | number)[]): JsonObject {
  let node: Json | undefined = value;
  for (const key of path) {
    if (Array.isArray(node)) {
      node = node[Number(key)];
    } else if (isJsonObject(node)) {
      node = node[String(key)];
    } else {
      node = undefined;
    }
  }
  if (!isJsonObject(node)) {
    throw new Error(`No object at ${path.join("/")}`);
  }
  return node;
}

function requiredNames(schema: JsonObject): string[] {
  const required = schema.required;
  return Array.isArray(required)
    ? required.filter((name): name is string => typeof name === "string")
    : [];
}

function arrayAt(value: Json, ...path: string[]): Json[] {
  const parent = objectAt(value, ...path.slice(0, -1));
  const array = parent[path.at(-1) ?? ""];
  if (!Array.isArray(array)) {
    throw new Error(`No array at ${path.join("/")}`);
  }
  return array;
}

type Mutation = [string, (schema: JsonObject) => void];

const INCOMPATIBLE_CHANGES: Mutation[] = [
  [
    "remove a field",
    (s) => {
      delete objectAt(s, "properties").cgroup_id;
      s.required = requiredNames(s).filter((name) => name !== "cgroup_id");
    },
  ],
  [
    "rename a field",
    (s) => {
      const properties = objectAt(s, "properties");
      properties.cgroup = properties.cgroup_id ?? null;
      delete properties.cgroup_id;
      s.required = requiredNames(s).map((name) => (name === "cgroup_id" ? "cgroup" : name));
    },
  ],
  [
    "add a required field",
    (s) => {
      objectAt(s, "properties").container_id = { type: ["string", "null"] };
      s.required = [...requiredNames(s), "container_id"];
    },
  ],
  [
    "stop requiring a field",
    (s) => {
      s.required = requiredNames(s).filter((name) => name !== "exit_code");
    },
  ],
  [
    "drop null from a nullable field",
    (s) => {
      objectAt(s, "properties", "cgroup_id").type = "string";
    },
  ],
  [
    "change a field's type",
    (s) => {
      objectAt(s, "$defs", "process", "properties", "pid").type = "string";
    },
  ],
  [
    "remove an enum value",
    (s) => {
      objectAt(s, "properties", "source_kind").enum = ["synthetic_fixture", "live_kernel"];
    },
  ],
  [
    "add a value to a closed enum",
    (s) => {
      arrayAt(s, "properties", "event_type", "enum").push("process_fork");
    },
  ],
  [
    "change a pattern",
    (s) => {
      objectAt(s, "properties", "boot_id").pattern = "^[0-9a-f]{32}$";
    },
  ],
  [
    "tighten a length limit",
    (s) => {
      objectAt(s, "$defs", "process", "properties", "comm").maxLength = 15;
    },
  ],
  [
    "change a numeric bound",
    (s) => {
      objectAt(s, "$defs", "process", "properties", "pid").minimum = 0;
    },
  ],
  [
    "change a constant",
    (s) => {
      objectAt(s, "properties", "schema").const = "agentforge.sensor.process";
    },
  ],
  [
    "allow unknown fields in a 1.0 record",
    (s) => {
      s.additionalProperties = true;
    },
  ],
  [
    "point a reference elsewhere",
    (s) => {
      objectAt(s, "properties", "parent").$ref = "#/$defs/process";
    },
  ],
  [
    "remove a definition",
    (s) => {
      delete objectAt(s, "$defs").process_ref;
    },
  ],
  [
    "change a shared definition",
    (s) => {
      objectAt(s, "$defs", "decimal_u64").pattern = "^[0-9]+$";
    },
  ],
  [
    "change a conditional rule",
    (s) => {
      objectAt(s, "allOf", 0, "then", "properties", "exit_code").type = "integer";
    },
  ],
  [
    "remove a conditional rule",
    (s) => {
      arrayAt(s, "allOf").pop();
    },
  ],
  [
    "change the schema identifier",
    (s) => {
      s.$id = "urn:agentforge:contracts:sensor:process-event:v2";
    },
  ],
];

const COMPATIBLE_CHANGES: Mutation[] = [
  [
    "edit titles, descriptions and comments",
    (s) => {
      s.title = "Edited title";
      s.description = "Edited description";
      s.$comment = "Edited comment";
      objectAt(s, "properties", "sequence").description = "Edited";
      objectAt(s, "$defs", "process").description = "Edited";
    },
  ],
  [
    "add an optional field",
    (s) => {
      objectAt(s, "properties").container_id = {
        description: "Added in a later minor version.",
        type: ["string", "null"],
        pattern: "^[0-9a-f]{64}$",
      };
    },
  ],
  [
    "add an optional field to a nested object",
    (s) => {
      objectAt(s, "$defs", "process", "properties").tid = { type: "integer", minimum: 1 };
    },
  ],
  [
    "add a definition used by a new optional field",
    (s) => {
      objectAt(s, "$defs").container = { type: ["string", "null"] };
      objectAt(s, "properties").container = { $ref: "#/$defs/container" };
    },
  ],
  [
    "reorder enum values, type lists and required names",
    (s) => {
      arrayAt(s, "properties", "source_kind", "enum").reverse();
      arrayAt(s, "properties", "observed_time_utc", "type").reverse();
      s.required = [...requiredNames(s)].reverse();
    },
  ],
];

describe("contract compatibility check", () => {
  const baseline = readJson(
    join(schemasDir, "sensor", "released", "process-event.v1.0.schema.json"),
  );

  function mutated(mutation: (schema: JsonObject) => void): JsonObject {
    const copy = structuredClone(baseline);
    if (!isJsonObject(copy)) {
      throw new Error("The released schema is not a JSON object");
    }
    mutation(copy);
    return copy;
  }

  it("finds nothing between a schema and itself", () => {
    expect(findIncompatibilities(baseline, structuredClone(baseline))).toEqual([]);
  });

  it.each(INCOMPATIBLE_CHANGES)("reports an incompatible change: %s", (_name, mutation) => {
    expect(findIncompatibilities(baseline, mutated(mutation))).not.toEqual([]);
  });

  it.each(COMPATIBLE_CHANGES)("accepts a compatible change: %s", (_name, mutation) => {
    expect(findIncompatibilities(baseline, mutated(mutation))).toEqual([]);
  });

  it("flags a compatible change as unreleased until a new minor snapshot exists", () => {
    const changed = mutated((s) => {
      objectAt(s, "properties").container_id = { type: ["string", "null"] };
    });
    expect(canonicalJson(stripAnnotations(changed))).not.toBe(
      canonicalJson(stripAnnotations(baseline)),
    );
  });

  it("removes annotations only at schema positions", () => {
    const schema: Json = {
      description: "dropped",
      properties: { description: { type: "string", title: "dropped" } },
      required: ["description"],
    };
    expect(stripAnnotations(schema)).toEqual({
      properties: { description: { type: "string" } },
      required: ["description"],
    });
  });
});
