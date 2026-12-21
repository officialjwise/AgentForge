import * as fixtures from "@/fixtures/workspace";
import type { FixtureState } from "@/lib/preview";

/**
 * The workspace data path.
 *
 * Every screen reads through `loadWorkspace`. Today the only implementation returns synthetic
 * fixtures, which is why every screen carries the "isolated fixture preview" label. Phase 3D-4
 * replaces this module's body with calls to the backend-for-frontend (3A/3B); the screens keep the
 * same types and do not change. This is the single place the fixtures are imported, so the live path
 * and the fixtures stay separate (design section 1).
 */
export interface WorkspaceSnapshot {
  organization: typeof fixtures.organization;
  user: typeof fixtures.currentUser;
  projects: readonly fixtures.FixtureProject[];
  members: readonly fixtures.FixtureMember[];
  invitations: readonly fixtures.FixtureInvitation[];
  activity: readonly fixtures.FixtureActivity[];
  /** The reference instant used to format relative times deterministically. */
  now: string;
}

export type WorkspaceResult =
  | { status: "ready"; data: WorkspaceSnapshot }
  | { status: "loading" }
  | { status: "error"; message: string };

export function loadWorkspace(state: FixtureState): WorkspaceResult {
  switch (state) {
    case "loading":
      return { status: "loading" };
    case "error":
      return {
        status: "error",
        message: "The workspace service did not respond. This is a simulated failure for the preview.",
      };
    case "empty":
      return {
        status: "ready",
        data: {
          organization: fixtures.organization,
          user: fixtures.currentUser,
          projects: [],
          members: fixtures.members.slice(0, 1),
          invitations: [],
          activity: [],
          now: fixtures.FIXTURE_NOW,
        },
      };
    default:
      return {
        status: "ready",
        data: {
          organization: fixtures.organization,
          user: fixtures.currentUser,
          projects: fixtures.projects,
          members: fixtures.members,
          invitations: fixtures.invitations,
          activity: fixtures.activity,
          now: fixtures.FIXTURE_NOW,
        },
      };
  }
}
