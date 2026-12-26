import type { Operation } from "../../api/operation";
import { flag, integer, list, named, nullable, oneOf, record, text, time } from "../../api/schema";
import { action, actionClass, role } from "../schemas";
import { figures, queueTitles, services } from "./catalogue";
const tag = "Overview";
const reads = { method: "GET", tag, access: "user", status: 200 } as const;
const count = integer(0, 9007199254740991);
const keysOf = <T extends object>(of: T) =>
  oneOf(...(Object.keys(of) as [keyof T & string, ...(keyof T & string)[]]));
export const getOverview = {
  ...reads,
  id: "getPlatformOverview",
  path: "/admin/v1/overview",
  summary: "Read the numbers of the platform",
  description:
    "Every number is counted in the database and says what it counts. null means that there is nothing to count from, which is not the same as zero. The numbers are up to a minute old. Every read is an entry in the audit trail, so do not ask more often than that.",
  duty: "overview.read",
  response: named(
    "PlatformOverview",
    record({
      counted_at: time,
      // Customers can only read at the moment.
      changes_paused: flag,
      figures: list(
        record({
          key: keysOf(figures),
          title: text(80),
          counts: text(200),
          value: nullable(count),
        }),
        40,
      ),
    }),
  ),
} as const satisfies Operation;
export const listServices = {
  ...reads,
  id: "listPlatformServices",
  path: "/admin/v1/services",
  summary: "See what runs",
  description:
    "Programs say twice a minute that they run. One that was not heard of for 90 seconds is down. A part that exists and is not connected yet says so, and so does one that a later phase builds: neither has numbers.",
  duty: "service.read",
  response: named(
    "PlatformServices",
    record({
      checked_at: time,
      services: list(
        record({
          key: keysOf(services),
          title: text(80),
          // degraded: it works, and something is late or does not fit.
          state: oneOf("working", "degraded", "down", "not_connected", "planned"),
          // What is wrong, in words. Nothing when it works.
          note: nullable(text(200)),
          // Only for programs: how many of them run, and the last time that one said so.
          processes: nullable(count),
          seen_at: nullable(time),
          queues: list(
            record({
              key: keysOf(queueTitles),
              title: text(80),
              waiting: count,
              // When the oldest one came.
              since: nullable(time),
              // Given up after many attempts. Somebody has to look.
              failed: count,
            }),
            8,
          ),
          // The phase of the plan that builds or connects it.
          phase: nullable(text(8)),
        }),
        40,
      ),
    }),
  ),
} as const satisfies Operation;
export const listControls = {
  ...reads,
  id: "listProtectiveControls",
  path: "/admin/v1/protective-controls",
  summary: "List what can be stopped at once",
  description:
    "Every control works immediately, needs a reason and is looked at by somebody else afterwards. Undoing one is never as quick: it takes the action named in reversal.",
  duty: "overview.read",
  response: named(
    "ProtectiveControls",
    record({
      controls: list(
        record({
          key: text(60),
          title: text(120),
          description: text(300),
          action,
          // The ID of the operation in this document.
          operation: text(60),
          // Who can use it without asking anybody.
          roles: list(role, 9),
          can_execute: flag,
          // null: there is nothing to undo.
          reversal: nullable(
            record({
              action,
              class: actionClass,
              operation: text(60),
              // Who decides about it.
              roles: list(role, 9),
            }),
          ),
        }),
        100,
      ),
    }),
  ),
} as const satisfies Operation;
export const getEvidenceHealth = {
  ...reads,
  id: "getEvidenceHealth",
  path: "/admin/v1/evidence-health",
  summary: "See whether evidence is kept",
  description:
    "About the working of the evidence store, never about its content or about who asked for it. Everything that is not known is null, and without a store that is all of it. The platform's own records wait here until a store takes them.",
  duty: "evidence.health.read",
  response: named(
    "EvidenceHealth",
    record({
      checked_at: time,
      store: record(
        {
          state: oneOf("not_connected", "working", "degraded", "down"),
          // How far behind it is, in seconds.
          ingestion_lag: nullable(count),
          // When the organization that waits longest for the next full verification had its last one. Null
          // as well when one of them had none since the store was started.
          last_verified_at: nullable(time),
          // The share of sources without a gap, in percent.
          coverage: nullable(integer(0, 100)),
          // Organizations that it has not verified lately. No evidence is read for them until it has.
          unverified: nullable(count),
          // Questions about evidence in the last 24 hours that failed at the store, that it was too busy
          // for, or of which nobody knows how they ended.
          unanswered_last_day: nullable(count),
        },
        // They came later, and an answer that was published once gets no further member that has to be
        // there. This version always sends them.
        ["unverified", "unanswered_last_day"],
      ),
      // Ceremonies, role grants and emergency accesses that are to become evidence.
      submissions: record({
        waiting: count,
        since: nullable(time),
        submitted: count,
      }),
      // The head of the audit trail that was last written outside of the database.
      anchor: record({
        last_sequence: nullable(count),
        anchored_at: nullable(time),
        entries_since: nullable(count),
      }),
    }),
  ),
} as const satisfies Operation;
export const overviewOperations = [
  getOverview,
  listServices,
  listControls,
  getEvidenceHealth,
] as const;
