// Every environment variable that the control plane's own table does not hold
// (services/api-gateway/src/config/variables.ts). Both together make the templates, the guide in
// docs/setup and the check that nothing is read without being described.
//
// source: default   built in; set it only to change something
//         generated the setup commands create it
//         owner     only Daniel can obtain it
//         script    package scripts or the hosting platform set it; never set it by hand
const local = { source: "default", needed: "Development" };
const made = { source: "generated", needed: "Development", secret: true };
const build = { source: "script", needed: "Build" };
const test = { source: "default", needed: "Tests" };
export const groups = [
  {
    title: "Local services",
    about:
      "Read by the `pnpm services:*` and `pnpm identity:*` commands and the Compose files. Set them in the shell to run a second copy beside the first one, for example `KC_PORT=58081 AF_IDENTITY_PROJECT=second pnpm identity:start`.",
    variables: {
      COMPOSE_PROJECT_NAME: {
        ...local,
        value: "A Compose project name",
        default: "agentforge-dev",
        about:
          "Name of the PostgreSQL and NATS containers and their volumes. A checkout that sets its own name keeps its own data.",
      },
      PG_MEMORY: {
        ...local,
        value: "A size such as 512m",
        default: "512m",
        about: "Memory limit of the PostgreSQL container. 256m is enough for development.",
      },
      NATS_MEMORY: {
        ...local,
        value: "A size such as 256m",
        default: "256m",
        about: "Memory limit of the NATS container. 128m is enough for development.",
      },
      AF_IDENTITY_PROJECT: {
        ...local,
        value: "A Compose project name",
        default: "agentforge-identity",
        about: "Name of the Keycloak and mail catcher containers and their volume.",
      },
      AGENTFORGE_DEV_HOME: {
        ...local,
        value: "A folder",
        default: "~/.agentforge",
        about:
          "Where a development machine keeps what belongs to no checkout: the credentials of the local identity stack, the owner's values for development and the anchors of the audit chain.",
      },
      KC_PORT: {
        ...local,
        value: "A port",
        default: "58080",
        about: "Loopback port of Keycloak: its sign-in pages and its administration console.",
      },
      MAIL_UI_PORT: {
        ...local,
        value: "A port",
        default: "58025",
        about: "Loopback port of the mail catcher's inbox.",
      },
      API_ORIGIN: {
        ...local,
        value: "An origin",
        default: "http://localhost:3001",
        about: "Where Keycloak may send people back to when a tool calls the API directly.",
      },
      ADMIN_API_ORIGIN: {
        ...local,
        value: "An origin",
        default: "http://127.0.0.1:3002",
        about:
          "Where Keycloak may send staff back to when a tool calls the administration API directly. Its host must not be the customers' one.",
      },
      PGADMIN_PORT: {
        ...local,
        value: "A port",
        default: "55050",
        about: "Loopback port of the optional database viewer.",
      },
      PGADMIN_DEFAULT_EMAIL: {
        ...made,
        secret: false,
        value: "An email address",
        about: "Sign-in name of the database viewer, in `.env.pgadmin`.",
      },
      PGADMIN_DEFAULT_PASSWORD: {
        ...made,
        value: "64 hexadecimal digits",
        about: "Password of the database viewer, in `.env.pgadmin`.",
      },
      PG_VIEWER_PASSWORD: {
        ...made,
        value: "64 hexadecimal digits",
        about: "Password of the viewer's read-only database role, in `.env.pgadmin`.",
      },
      DOCKER_HOST: {
        source: "script",
        needed: "Never",
        value: "Must be unset",
        about:
          "Docker's own variable. The database viewer refuses to run while it points at another machine.",
      },
    },
  },
  {
    title: "Credentials of the local identity stack",
    about:
      "Kept in `~/.agentforge/identity/identity.env`, readable by you only. `pnpm identity:start` creates every value except the last five, which are yours to fill in. The gateway's `OIDC_*_KEY` and `STAFF_OIDC_*_KEY` variables hold the same keys.",
    variables: {
      KC_DB_PASSWORD: { ...made, value: "Random text", about: "Password of Keycloak's database." },
      KC_PROVISIONER_ID: {
        ...made,
        secret: false,
        value: "A client name",
        about: "Client with which the setup commands configure Keycloak.",
      },
      KC_PROVISIONER_SECRET: { ...made, value: "Random text", about: "Its secret." },
      KC_ADMIN_USERNAME: {
        ...made,
        secret: false,
        value: "A user name",
        about: "Your account in the Keycloak administration console.",
      },
      KC_ADMIN_PASSWORD: {
        ...made,
        value: "28 letters and digits",
        about: "Its password. Read it with `pnpm identity:credentials admin --copy`.",
      },
      DEV_SERVICE_KEY: {
        ...made,
        value: "EC P-256 private key (PKCS#8, base64url)",
        about: "Private key of a synthetic service account, for tests.",
      },
      DEV_PROVISIONER_KEY: {
        ...made,
        value: "EC P-256 private key (PKCS#8, base64url)",
        about: "Private key of the synthetic client that may create empty tenants, for tests.",
      },
      KC_GOOGLE_CLIENT_ID: {
        source: "owner",
        needed: "Google sign-in",
        value: "From Google Cloud",
        about: "Client ID of the Google OAuth client. See [Google sign-in](oauth-google.md).",
      },
      KC_GOOGLE_CLIENT_SECRET: {
        source: "owner",
        needed: "Google sign-in",
        secret: true,
        value: "From Google Cloud",
        about: "Its secret.",
      },
      KC_GITHUB_CLIENT_ID: {
        source: "owner",
        needed: "GitHub sign-in",
        value: "From GitHub",
        about: "Client ID of the GitHub OAuth app. See [GitHub sign-in](oauth-github.md).",
      },
      KC_GITHUB_CLIENT_SECRET: {
        source: "owner",
        needed: "GitHub sign-in",
        secret: true,
        value: "From GitHub",
        about: "Its secret.",
      },
      DEV_MAIL_ADDRESSES: {
        source: "owner",
        needed: "Trying a real Google or GitHub account",
        value: "Email addresses, separated by commas",
        about:
          "Real addresses that the local mail catcher accepts as well. Without this it takes only `.test` addresses. It keeps the messages and never forwards one.",
      },
      MAIL_RECIPIENTS: {
        source: "script",
        needed: "Development",
        value: "A regular expression",
        about: "What the mail catcher accepts. The commands make it from `DEV_MAIL_ADDRESSES`.",
      },
    },
  },
  {
    title: "Keycloak's pages and messages",
    about:
      "Read by the AgentForge themes inside the Keycloak container. The local Compose file sets the first three; a hosted Keycloak needs all that apply.",
    variables: {
      AGENTFORGE_ENVIRONMENT_LABEL: {
        ...local,
        needed: "Staging",
        value: "A short text",
        default: "Local development",
        about:
          "Shown on every sign-in page and in every message, so nobody mistakes a test for the real thing. Leave it out in production.",
      },
      AGENTFORGE_CUSTOMER_URL: {
        ...local,
        needed: "Staging and production",
        value: "An origin",
        default: "http://localhost:3200",
        about: "Where the customer pages lead back to.",
      },
      AGENTFORGE_STAFF_URL: {
        ...local,
        needed: "Staging and production",
        value: "An origin",
        default: "http://127.0.0.1:3302",
        about: "Where the staff pages lead back to.",
      },
      AGENTFORGE_PRIVACY_URL: {
        source: "owner",
        needed: "Public launch",
        value: "An address",
        about: "Privacy notice. Without it, the pages show no link.",
      },
      AGENTFORGE_TERMS_URL: {
        source: "owner",
        needed: "Public launch",
        value: "An address",
        about: "Terms of service. Without it, the pages show no link.",
      },
      AGENTFORGE_HELP_URL: {
        source: "owner",
        needed: "Public launch",
        value: "An address",
        about: "Help pages. Without it, the pages show no link.",
      },
    },
  },
  {
    title: "Web applications",
    about:
      "None of these is a secret, and no secret belongs in a web application: browsers can read what a page is built with. A name that starts with `NEXT_PUBLIC_` ends up in the browser.",
    variables: {
      AF_WEB_FIXTURE_PREVIEW: {
        ...build,
        value: "1 or unset",
        about:
          "Builds the customer web application with made-up data for design reviews. An integrated or deployed build refuses it.",
      },
      AF_WEB_INTEGRATED: {
        ...build,
        value: "1 or unset",
        about: "Marks a build for real use, which can never contain the made-up data.",
      },
      AF_WEB_DIST_DIR: { ...build, value: "A folder", about: "Output folder of that build." },
      AF_WEB_TSCONFIG: { ...build, value: "A file", about: "TypeScript settings of that build." },
      AF_ADMIN_FIXTURE_PREVIEW: {
        ...build,
        value: "1 or unset",
        about: "Builds the staff console with made-up data for design reviews.",
      },
      NEXT_PUBLIC_AF_ADMIN_MODE: {
        ...build,
        value: "The name of the mode",
        about: "Tells the staff console's pages which of the two builds they are.",
      },
      AF_ADMIN_DIST_DIR: { ...build, value: "A folder", about: "Output folder of that build." },
      NEXT_PUBLIC_SITE_URL: {
        source: "owner",
        needed: "Public launch",
        value: "An origin",
        about:
          "Public address of the website. Unset, the website names no canonical address. Set it after you approve a domain.",
      },
      NEXT_PUBLIC_SITE_INDEXABLE: {
        source: "owner",
        needed: "Public launch",
        value: "true or false",
        default: "false",
        about: "Whether search engines may list the website. It needs `NEXT_PUBLIC_SITE_URL`.",
      },
      NEXT_TELEMETRY_DISABLED: {
        ...build,
        value: "1",
        about: "Keeps Next.js from sending usage data. The package scripts set it.",
      },
      VERCEL: {
        ...build,
        value: "Set by Vercel",
        about: "Present on the hosting platform. It blocks a build with made-up data.",
      },
    },
  },
  {
    title: "Tests, checks and tools",
    about: "Never set these for a running service. The gateway refuses to start with `TEST_AUTH`.",
    variables: {
      TEST_AUTH: {
        ...test,
        value: "1",
        about: "Lets the test suites name their callers. It works only with `NODE_ENV=test`.",
      },
      CONFIRM_RESET: {
        ...test,
        value: "disposable-agentforge",
        about:
          "Second confirmation for `db:reset`, which deletes the local control database. It also needs `NODE_ENV=test`.",
      },
      CONTRACT_BASE: {
        ...test,
        value: "A commit",
        default: "origin/main",
        about: "The revision that API contracts are compared with. CI sets it.",
      },
      CI: { source: "script", needed: "CI", value: "true", about: "Set by GitHub Actions." },
      THOROUGH: {
        ...test,
        value: "10",
        default: "1",
        about: "How many times as many made-up cases the tests of the policy engine try.",
      },
      AF_E2E_TARGET: {
        ...test,
        value: "integrated or unset",
        about: "Runs the browser tests of a web application against its integrated build.",
      },
      PLAYWRIGHT_BASE_URL: {
        ...test,
        value: "An origin",
        about: "Tests a web application that is already running instead of starting one.",
      },
      GALLERY_ROOT: {
        ...test,
        value: "A folder",
        about: "Where the customer web application's screenshots go, outside the repository.",
      },
      GALLERY_BEFORE: {
        ...test,
        value: "A folder",
        about: "Earlier screenshots to compare with.",
      },
      AF_ADMIN_GALLERY_DIR: {
        ...test,
        value: "A folder",
        about: "Where the staff console's screenshots go, outside the repository.",
      },
      AF_ADMIN_GALLERY_BEFORE: {
        ...test,
        value: "A folder",
        about: "Earlier screenshots to compare with.",
      },
      VAULT_ACCESSD: {
        ...test,
        value: "An absolute path",
        about:
          "The client and server program of the evidence vault, for `pnpm backend:test joint`.",
      },
      VAULT_CONTROL: {
        ...test,
        value: "An absolute path",
        about:
          "For `joint`: a program that takes `crash`, `stop`, `freeze`, `thaw` or `start`, does that to the vault's process and comes back when it is done. With `damage` or `mend` and an organization it changes one stored digit of that organization, or puts it back. With `lock` or `unlock` it takes the lock of that organization, or lets go of it.",
      },
      VAULT_FACTS: {
        ...test,
        value: "A JSON file",
        about:
          "For `joint`: what was put into the vault. Its folder, and for each of two organizations the ID, the collector, the number of records and one evidence ID.",
      },
      VAULT_ID: {
        ...test,
        value: "A name",
        about: "For `joint`: the name of the vault.",
      },
      VAULT_KEYS: {
        ...test,
        value: "A folder",
        about:
          "For `joint`: the two test keys that `pnpm evidence:keys --directory` made. The vault has to know both services and nobody else.",
      },
      VAULT_PROGRAMS: {
        source: "default",
        needed: "`pnpm evidence:vault`",
        value: "A folder",
        default: "build/release/native",
        about: "Where the programs of the evidence vault are, if they were built somewhere else.",
      },
      VAULT_ROUNDS: {
        ...test,
        value: "3",
        default: "10",
        about:
          "For `joint`: how often the vault's process is killed while people read, and again while the relay tells it about scopes.",
      },
      VAULT_SOCKET: {
        ...test,
        value: "An absolute path",
        about: "For `joint`: the socket on which the vault listens.",
      },
      REMOTION_BROWSER_EXECUTABLE: {
        source: "default",
        needed: "Product film",
        value: "A file",
        about: "Browser that renders the product film, if it is not found by itself.",
      },
    },
  },
  {
    title: "Native sensor",
    about:
      "The sensor itself reads no environment variable. Its settings are in a JSON file. These belong to its build and its tests.",
    variables: {
      CC: { ...build, source: "default", value: "A compiler", about: "C compiler for CMake." },
      CXX: { ...build, source: "default", value: "A compiler", about: "C++ compiler for CMake." },
      VCPKG_ROOT: {
        ...build,
        source: "default",
        value: "A folder",
        about: "Where vcpkg is installed.",
      },
      AGENTFORGE_UPDATE_GOLDEN: {
        ...test,
        value: "1",
        about: "Rewrites the expected test output instead of comparing with it.",
      },
      AGENTFORGE_PRIVATE_EVIDENCE: {
        ...test,
        value: "A folder",
        about: "Preserved test runs outside the repository. Without it, their checks are skipped.",
      },
      AGENTFORGE_REQUIRE_LOCAL_EVIDENCE: {
        ...test,
        value: "1",
        about: "Makes those checks fail instead of being skipped.",
      },
      AGENTFORGE_VERIFY_PROC_ROOT: {
        ...test,
        value: "A folder",
        default: "/",
        about: "Root under which `verify-ebpf-env.sh` looks for `proc`, for its own tests.",
      },
      AGENTFORGE_VERIFY_SYSFS_ROOT: {
        ...test,
        value: "A folder",
        default: "/",
        about: "The same for `sys`.",
      },
      AGENTFORGE_VERIFY_BOOT_ROOT: {
        ...test,
        value: "A folder",
        default: "/",
        about: "The same for `boot`.",
      },
      VERIFY_EBPF_ENV_BASH: {
        ...test,
        value: "A shell",
        about: "Runs that test with another version of bash.",
      },
    },
  },
];
