# Third-party notices

AgentForge is proprietary software owned by J-Wise Tech Solutions (see [LICENSE](LICENSE)).
It uses the third-party components listed below, each under its own license. Nothing in the
AgentForge license supersedes these terms.

The website inventory below was generated on 2026-12-06 from the installed dependency tree with
`pnpm licenses list --prod --json` and `pnpm licenses list --json`, then reviewed by hand. The
native, contract and tooling sections were added on 2026-12-07 (Phase 0B, branch
`chore/phase-0b-engineering-foundation`). Update this file in the same change as any dependency.

Since Phase 0B the CI job `licenses` checks the whole npm inventory, and the `native-linux` job
checks the vcpkg SPDX documents. Both use `scripts/check-licenses.mjs` against
`scripts/license-policy.json` (ADR-0009 section 2, FR-SEC-004). Permissive licenses on the policy's
allowed list pass. Any other license needs an exception approved by the owner, and an unknown
license never passes. The first inventory on 2026-12-07 had 405 npm packages: 400 allowed and 5
under licenses that need an owner decision (the MPL-2.0 and LGPL-3.0-or-later packages named
below). The owner approved those exceptions the same day (DEC-0B-14), and the check now passes.

## Shipped in the public website (production dependencies)

| Component | Version | License | Use |
|---|---|---|---|
| next | 16.5.0 | MIT | Web framework and build |
| react, react-dom, scheduler | 19.3.1, 19.3.1, 0.28.0 | MIT | UI runtime |
| lucide-react | 1.88.0 | ISC | Icons |
| @fontsource-variable/inter | 5.3.1 | SIL OFL 1.1 | Inter typeface, self-hosted |
| @fontsource-variable/jetbrains-mono | 5.3.1 | SIL OFL 1.1 | JetBrains Mono typeface, self-hosted |
| styled-jsx, client-only, @swc/helpers | 5.1.6, 0.0.1, 0.5.24 | MIT, MIT, Apache-2.0 | Next.js runtime helpers |
| postcss, nanoid, picocolors, source-map-js | 8.5.23, 3.3.20, 1.1.1, 1.3.0 | MIT, MIT, ISC, BSD-3-Clause | Next.js build dependencies |
| caniuse-lite | 1.0.30001830 | CC-BY-4.0 | Browser support data used at build time |

Other production-tree packages are MIT, ISC or Apache-2.0 build helpers (Babel, Browserslist,
semver and similar) pulled in by Next.js.

### Optional native image dependencies (review before redistribution)

Next.js installs `sharp` 0.35.6 (Apache-2.0) as an optional dependency for image optimization,
which brings `@img/sharp-libvips-*` 1.3.5 under **LGPL-3.0-or-later**. The public website does
not use Next.js image optimization, but its standalone build (`output: "standalone"`) copies sharp
and the libvips binary for the build platform into `apps/website/.next/standalone`, and the root
`Dockerfile` copies that folder into its runtime image. The pages sent to visitors' browsers do
not contain them. The owner approved this exception on 2026-12-07 (DEC-0B-14) for unmodified use
in development, builds and hosting that J-Wise Tech Solutions operates. Before any artifact that
contains libvips (a container image, desktop or server bundle) is distributed to anyone else, the
LGPL obligations (notice, source availability of libvips, relinking) must be reviewed and
recorded in an ADR.

## Development and test tooling (not shipped)

| License | Packages (examples) |
|---|---|
| MIT | TypeScript tooling, ESLint plugins, Vitest, Tailwind CSS, Testing Library, jsdom and most of the tree |
| Apache-2.0 | Playwright, @playwright/test, TypeScript |
| MPL-2.0 | axe-core, @axe-core/playwright (accessibility checks); lightningcss (Tailwind CSS v4 engine) |
| BSD-2-Clause, BSD-3-Clause | espree, eslint-scope, estraverse, entities, uri-js and others |
| BlueOak-1.0.0 | minimatch, lru-cache, graceful-fs |
| CC0-1.0 | language-subtag-registry |

MPL-2.0 is file-level copyleft. These tools are used unmodified during development and testing
and are not distributed with AgentForge. The owner approved their exceptions in
`scripts/license-policy.json` on 2026-12-07 (DEC-0B-14), together with the conditional one for
`@img/sharp-libvips-*` (LGPL-3.0-or-later).

## Native dependencies (Phase 0B to 1D, from vcpkg at baseline `20cea6e1fcc975e6c3cc4dc406b8030e12bcbe31`)

| Component | Version | License | Use |
|---|---|---|---|
| nlohmann-json | 3.12.0 (port revision 2) | MIT | JSON parsing in the `forge-sensor` fixture loader; compiled into the `agentforge_sensor` static library. Its notice must accompany any binary that contains it |
| GoogleTest | 1.18.0 | BSD-3-Clause | Native unit tests only; not part of any shipped binary |
| Google Benchmark | 1.10.0 | Apache-2.0 | Phase 1A micro-benchmarks only (`benchmarks` vcpkg feature, `bench` preset); not part of any shipped binary |
| OpenSSL | 3.5.10 (port revision 0) | Apache-2.0 | Phase 1D sensor transport (TLS 1.3 with mutual authentication) and spool encryption (AES-256-GCM), linked statically into ForgeSensor binaries and the development test receiver and PKI tool (ADR-0023, DEC-1D-06). Phase 2A: SHA-256 and Ed25519 signatures (libcrypto only) in `native/evidence-integrity`, its tools and tests (ADR-0024, ADR-0025). Phase 2B: libcrypto in `native/forge-forensics` (the development vault) and `native/event-processing` (the transport codec moved from the sensor; see the module map) (ADR-0040). The Apache-2.0 license text and the OpenSSL notices must accompany any binary that contains it; nothing is distributed outside J-Wise Tech Solutions in 1D |
| vcpkg-cmake, vcpkg-cmake-config, vcpkg-cmake-get-vars | 2026-11-09, 2026-07-21, 2025-05-29 | MIT | vcpkg build helpers; not shipped |

CI uploads the SPDX documents that vcpkg writes for these ports (`vcpkg.spdx.json`) as the
`native-dependency-sbom-spdx` artifact.

### Linux system libraries linked by the Phase 1B eBPF build (lab and CI only, not distributed)

Only the `linux-integration` preset (`AGENTFORGE_ENABLE_EBPF=ON`) links these, dynamically, from
the operating system's packages (Ubuntu 24.04). They are not vendored, not built from source and
not part of any distributed artifact; Phase 1B distributes nothing. The owner approved their use
on 2026-12-07 (DEC-1B-03), with a gate: before any artifact that links libelf leaves J-Wise Tech
Solutions, its LGPL obligations are reviewed (ADR-0009 section 2).

| Component | Version (lab) | License elected | Use |
|---|---|---|---|
| libbpf | 1.3.0 (`libbpf-dev`) | BSD-2-Clause (libbpf is dual licensed LGPL-2.1 OR BSD-2-Clause) | Loading the BPF objects, ring buffer consumption (`agentforge_sensor_ebpf`); its headers (`bpf_helpers.h`, `bpf_tracing.h`, `bpf_core_read.h`) are included by the BPF program |
| libelf (elfutils) | 0.190 (`libelf-dev`) | LGPL-3.0-or-later (dual licensed GPL-2.0-or-later OR LGPL-3.0-or-later), dynamic linking only | ELF parsing, required by libbpf |
| zlib | 1.3 (`zlib1g`) | Zlib | Required by libbpf and libelf |

`vmlinux.h` is generated per kernel from the running kernel's BTF into the build directory
(`build/<preset>/generated/`) and is never committed or distributed. It describes the Linux
kernel's types (the kernel is GPL-2.0); it is compiled only into the BPF object.

The BPF object `af_process.bpf.o` declares the license string `Dual BSD/GPL` provisionally
(DEC-1B-02, ADR-0009 section 3). It is not distributed outside J-Wise Tech Solutions before the
legal review (OD-06). The generated skeleton embeds this object in the loader binary
(`forge_sensor_smoke`), so the same restriction applies to that binary.

bpftool 7.4.0 (GPL-2.0-only OR BSD-2-Clause, from `linux-tools-common`) generates the skeleton
header and `vmlinux.h`; it is a build tool and nothing of it is linked.

## Contract and test tooling (Phase 0B, not shipped)

| Component | Version | License | Use |
|---|---|---|---|
| Ajv | 8.20.0 | MIT | JSON Schema validation in the contract tests (`packages/contracts`) |
| fast-deep-equal, json-schema-traverse, require-from-string | 3.1.3, 1.0.0, 2.0.2 | MIT | Ajv dependencies |
| fast-uri | 3.1.9 | BSD-3-Clause | Ajv dependency |
| Vitest | 5.1.2 | MIT | Contract test runner |
| TypeScript, @types/node | 6.0.3, 22.20.7 | Apache-2.0, MIT | Type checking of the contract package |

## Policy engine (packages/policy-engine, Phase 5A.1, a library that nothing ships yet)

| Component | Version | License | Use |
|---|---|---|---|
| Ajv and its dependencies (as above) | 8.20.0 | MIT; fast-uri BSD-3-Clause | Checks facts, bundles and the arguments of tools against their schemas |
| fast-check, pure-rand | 5.0.1, 8.4.2 | MIT | Made-up calls and rules in the tests; not shipped |

## CI actions (Phase 0B, pinned by commit SHA)

| Action | Version | License |
|---|---|---|
| actions/checkout, actions/setup-node | 4.4.0 | MIT |
| actions/cache | 4.3.0 | MIT |
| actions/upload-artifact | 4.6.2 | MIT |
| pnpm/action-setup | 4.3.0 | MIT |
| actions/setup-go (Phase 4A) | 6.5.0 | MIT |

## Identity sign-in theme (infrastructure/identity/themes/agentforge, Phase 3B)

| Component | Version | License | Use |
|---|---|---|---|
| Keycloak theme templates (keycloak.v2 and base) | 26.8.4 | Apache-2.0 | 22 FreeMarker templates adapted and modified by AgentForge; each modified file states the change, and `themes/NOTICE.md` keeps the upstream notices (Apache-2.0 section 4) |
| Inter (from @fontsource-variable/inter) | 5.3.1 | SIL OFL 1.1 | `inter-latin-opsz-normal.woff2`, unmodified, licence text beside it |
| JetBrains Mono (from @fontsource-variable/jetbrains-mono) | 5.3.1 | SIL OFL 1.1 | `jetbrains-mono-latin-wght-normal.woff2`, unmodified, licence text beside it |
| Google Sans Medium, Latin part (from Google Fonts) | 77 | SIL OFL 1.1 | `google-sans-latin-500.woff2`, unmodified, licence text beside it. Only the label of Google's sign-in button uses it |
| Lucide icon shapes | 1.88.0 | ISC (some shapes derive from Feather, MIT) | Icons in `icons.ftl` and `resources/css/icons.css`; the ISC and MIT texts are in `themes/NOTICE.md` |

## Postman collection format (postman/format, not part of the product)

| Component | Version | License | Use |
|---|---|---|---|
| JSON Schema of the Postman collection format, from [postmanlabs/schemas](https://github.com/postmanlabs/schemas) | 2.1.0 | Apache-2.0 | `collection-2.1.0.json`, unmodified. A test checks our collections against it. The licence text is in `infrastructure/identity/themes/LICENSE-keycloak-apache-2.0.txt` |

## Container images for local development (Phases 3A and 3B, not distributed)

Pulled from their publishers by digest and run unchanged on a developer's machine and in CI.

| Image | Version | License of the program | Use |
|---|---|---|---|
| postgres (Alpine) | 17.12 | PostgreSQL License | Database |
| nats (Alpine) | 2.12.15 | Apache-2.0 | Event stream |
| Keycloak | 26.8.4 | Apache-2.0 | Identity provider |
| axllent/mailpit | 1.35.1 | MIT | Local inbox |
| dpage/pgadmin4 | 9.20.0 | PostgreSQL License | Optional view of the database |

The images also hold a Linux base system under its own licenses. Review those before AgentForge distributes an image that builds on one of them.

## Build and analysis tools (used, not distributed)

| Tool | License | Note |
|---|---|---|
| LLVM and Clang 18 (clang-format, clang-tidy, clangd) | Apache-2.0 WITH LLVM-exception | Compiler on Linux; format, lint and language server everywhere |
| Apple Clang (Xcode Command Line Tools) | Apple license terms | Compiler on macOS |
| GCC 13 | GPL-3.0-or-later with the GCC Runtime Library Exception | Compiler on Linux; the exception covers the runtime libraries linked into compiled programs |
| CMake | BSD-3-Clause | Build configuration |
| Ninja | Apache-2.0 | Build execution |
| vcpkg (tool) | MIT | Native dependency manager |
| ShellCheck | GPL-3.0-or-later | Lint of shell scripts; run as a tool only, nothing linked |

## Product film (apps/explainer)

The homepage film (`apps/website/public/media/explainer/`) was produced with the tools below. Only
the encoded video, poster and captions are published; none of these tools or model files are
shipped. Details and checksums are in `apps/explainer/README.md`.

| Component | Version | License | Use |
|---|---|---|---|
| remotion, @remotion/bundler, @remotion/cli, @remotion/renderer | 4.0.548 | Remotion License (free for individuals and companies of up to three people; a Company License is required beyond that) | Renders the film from React. J-Wise Tech Solutions qualifies as a one-person company (owner confirmation, 2026-12-07). Recorded as `LicenseRef-Remotion-License`, verified against the reviewed `LICENSE.md` digest (DEC-WEB-01). |
| Kokoro-82M v1.0 weights | v1.0 | Apache-2.0 | Synthetic narration voice |
| kokoro-onnx, onnxruntime | 0.6.1, 1.32.0 | MIT | Local speech synthesis |
| phonemizer, espeak-ng (espeakng-loader) | 3.6.0, 0.2.4 | GPL-3.0 | Local phonemization only, not distributed |
| faster-whisper, CTranslate2, Whisper base.en weights | 1.2.1, 4.9.2 | MIT | Local speech-recognition check of the narration |
| numpy, scipy, soundfile | 2.5.5, 1.18.1, 0.14.0 | BSD-3-Clause | Original procedural score and mix |
| ffmpeg, cwebp | 7.1.1, libwebp | GPL (build with libx264), BSD-3-Clause | Local encoding only, not distributed |
| ws (security override) | 8.23.4 | MIT | Replaces ws 8.21.0 pinned by @remotion/renderer (GHSA-37g9-w4hg-h9qr, GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr) |
| semver (security override) | 7.8.6 | ISC | Replaces semver 7.5.3 pinned by @remotion/cli, @remotion/studio and @remotion/studio-server (GHSA-rfgr-cjwv-66j6); its lru-cache 6.0.0 and yallist 4.0.0 dependencies leave the tree |
| mediabunny, @mediabunny/aac-encoder, flac-encoder, mp3-encoder; memfs, fs-monkey; argparse | 1.66.0; 3.4.3, 1.0.3; 2.0.1 | MPL-2.0; Unlicense; Python-2.0 | Transitive packages of the Remotion Studio and media packages, used unmodified while rendering; not distributed. Owner-approved exceptions in `scripts/license-policy.json` (DEC-WEB-01) |

The music is original work synthesised for the film; no samples, loops or presets were used. The
film renders the website's own fonts (Inter and JetBrains Mono, SIL OFL 1.1) and icons
(lucide-react, ISC).

## ForgeRuntime (`services/sandbox-manager`, Phase 4A, not distributed)

The licence of each module was read from its source. `services/sandbox-manager/tools/licenses.json`
holds the list with a digest of every licence file, and CI compares it. The notices have to
accompany any binary that is handed out later.

| Component | Version | License | Use |
|---|---|---|---|
| Go toolchain and standard library | 1.26.12 | BSD-3-Clause | Compiler; the library is part of every program |
| connectrpc.com/connect | 1.21.1 | Apache-2.0 | Calls between broker, workers and callers |
| google.golang.org/protobuf | 1.36.12 | BSD-3-Clause | Messages |
| github.com/jackc/pgx/v5, puddle/v2, pgpassfile, pgservicefile | 5.13.0, 2.2.3, 1.0.0, 2024-06-06 | MIT | PostgreSQL client |
| github.com/golang-jwt/jwt/v5 | 5.4.0 | MIT | Checking signatures of tokens |
| github.com/nats-io/nats.go, nkeys, nuid | 1.56.0, 0.4.17, 1.0.1 | Apache-2.0 | Publishing events |
| github.com/klauspost/compress | 1.20.4 | BSD-3-Clause, with parts under Apache-2.0 and MIT | Needed by nats.go |
| golang.org/x/crypto, sync, sys, text | 0.58.0, 0.24.0, 0.50.0, 0.43.0 | BSD-3-Clause | Needed by the modules above |
| github.com/nats-io/nats-server/v2, jwt/v2 | 2.15.3, 2.8.3 | Apache-2.0 | Tests only: the event stream inside the test process |
| github.com/minio/highwayhash | 1.0.4 | Apache-2.0 | Tests only, needed by nats-server |
| github.com/antithesishq/antithesis-sdk-go | 0.9.0 (no-op) | MIT | Tests only, needed by nats-server |
| golang.org/x/time | 0.16.0 | BSD-3-Clause | Tests only, needed by nats-server |

Build tools, used and not distributed: buf 1.76.0 (Apache-2.0), protoc-gen-go (BSD-3-Clause),
protoc-gen-connect-go (Apache-2.0), staticcheck 0.8.2 (MIT).

## Upstream references used for design only

linear.app and cursor.com were named as visual and storytelling references. Tetragon, Isovalent
and Grafana (Hubble) material, Autopsy, Timesketch, Velociraptor, TRACE and Magnet Forensics were
named by the owner as references for the ForgeSensor and ForgeForensics previews. No code,
assets, copy, layouts or trade dress were copied from any of them, and no third-party product
names or logos appear on the website. Reachability from the build environment during Phase 0A is
recorded in `docs/design/reference-study.md`.

## Brand assets

The AgentForge name, wordmark, mark and app icon in `packages/ui/src/brand/` are original,
provisional assets created for this project. Final brand approval rests with the owner.

The GitHub Invertocat and the Google "G" on the identity sign-in pages are used unmodified as
trademarks inside the providers' buttons only, under each owner's brand guidelines. Their sources and the
guidelines are in `infrastructure/identity/themes/NOTICE.md`.

## Private API gateway and generated client (Phase 3A)

See the [direct dependency inventory and versions](docs/api/phase-3a.md#direct-dependency-notices). Preserve upstream licenses and applicable NOTICE files with any future build artifact. This change authorizes no distribution.

Phase 3B added two packages for signing in, and one they need:

| Component | Version | License | Use |
|---|---|---|---|
| openid-client | 6.9.1 | MIT | Requests to the identity provider |
| jose | 6.3.1 | MIT | Checking signatures of tokens |
| oauth4webapi | 3.8.9 | MIT | Required by openid-client |

`packages/email` uses no third-party package.

On 2026-12-21 Daniel approved one exception under ADR-0009 §2 for **tweetnacl 1.0.3** (TweetNaCl-js contributors, [Unlicense text as installed](services/api-gateway/notices/tweetnacl-1.0.3.LICENSE)). It is used unmodified, only as a transitive dependency of the official NATS JavaScript clients through @nats-io/nkeys in the private API gateway. A change to the version, license, code or scope requires fresh review. The blanket license allowlist is unchanged. The gateway lint guard checks the resolved dependency paths, version, license and file hashes in addition to the repository license inventory.
