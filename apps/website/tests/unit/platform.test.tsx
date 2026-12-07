import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeployFlowDemo } from "@/components/demos/DeployFlowDemo";
import { SensorConsole } from "@/components/demos/forensics/SensorConsole";
import { ToolCallDemo } from "@/components/demos/ToolCallDemo";
import { ProjectWorkspaceDemo } from "@/components/demos/workspace/ProjectWorkspaceDemo";
import {
  activityAt,
  FINAL_STEP,
  sprintCounts,
  stepAt,
  STORY_END,
  summaryAt,
  taskState,
} from "@/components/demos/workspace/script";
import { moduleGroups, platformModules } from "@/content/modules";
import { routes } from "@/content/routes";
import {
  activity,
  project,
  projectSummary,
  release,
  tasks,
  toolCall,
  toolFamilies,
} from "@/content/story";

const srcDir = join(__dirname, "../../src");

describe("platform map", () => {
  it("lists the twenty modules once each", () => {
    const names = platformModules.map((m) => m.name);
    expect(names).toHaveLength(20);
    expect(new Set(names).size).toBe(20);
    for (const name of [
      "Forge IDE",
      "Forge Web",
      "Forge CLI",
      "Forge Extension",
      "ForgeCore",
      "ForgeHarness",
      "ForgeMemory",
      "ForgeIndex",
      "ForgeBrowser",
      "ForgeTest",
      "ForgeArtifacts",
      "ForgeRuntime",
      "ForgeTerminal",
      "ForgeMCP",
      "ForgeDeploy",
      "ForgeSensor",
      "ForgeForensics",
      "ForgeShield",
      "ForgeObserve",
      "ForgeIdentity",
    ]) {
      expect(names, name).toContain(name);
    }
  });

  it("links modules only to registered routes", () => {
    const paths = new Set(routes.map((r) => r.path));
    for (const group of moduleGroups) {
      expect(group.modules.length, group.title).toBeGreaterThan(0);
      for (const m of group.modules) if (m.href) expect(paths.has(m.href), m.name).toBe(true);
    }
  });
});

describe("project workspace story", () => {
  it("ends on the state recorded in story.ts", () => {
    expect(stepAt(0)).toBe(0);
    expect(stepAt(STORY_END)).toBe(FINAL_STEP);
    for (const task of tasks) {
      const s = taskState(task, FINAL_STEP);
      expect(s.status, task.id).toBe(task.status);
      expect(s.link, task.id).toBe(task.link);
      expect(s.blocker, task.id).toBe(task.blocker);
    }
    expect(activityAt(FINAL_STEP)).toEqual(activity);
    expect(summaryAt(FINAL_STEP).points).toEqual(projectSummary.points);
  });

  it("keeps the sprint totals consistent at every step", () => {
    for (let step = 0; step <= FINAL_STEP; step++) {
      const c = sprintCounts(step);
      expect(c.done, `step ${step}`).toBe(project.sprint.done);
      expect(c.todo + c.in_progress + c.in_review + c.blocked + c.done, `step ${step}`).toBe(
        project.sprint.total,
      );
    }
    expect(sprintCounts(0)).toMatchObject({ in_review: 0, blocked: 0, in_progress: 3 });
    // The numbers the AI summary quotes.
    expect(sprintCounts(FINAL_STEP)).toMatchObject({ in_progress: 2, in_review: 1, blocked: 1 });
  });

  it("starts before the pull request and the blocker", () => {
    expect(activityAt(0).map((a) => a.id)).toEqual(["act-3", "act-2", "act-1"]);
    const stk31 = tasks.find((t) => t.id === "STK-31")!;
    expect(taskState(stk31, 0)).toMatchObject({ status: "in_progress", link: undefined });
    expect(taskState(stk31, 2).note).toMatch(/Marco Ruiz/);
  });
});

describe("ProjectWorkspaceDemo", () => {
  it("is labeled as a planned concept and shows the complete board without motion", () => {
    render(<ProjectWorkspaceDemo />);
    const region = screen.getByRole("group", { name: "Project workspace" });
    expect(within(region).getByText("Concept preview")).toBeTruthy();
    expect(within(region).getByText("Planned")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pause the / })).toBeNull();

    const blocked = screen.getByRole("group", { name: "Blocked: 1 tasks" });
    expect(within(blocked).getByText(/Waiting for approval to run the migration/)).toBeTruthy();
    const review = screen.getByRole("group", { name: "In review: 1 tasks" });
    expect(within(review).getByText(/PR #214/)).toBeTruthy();
    expect(screen.getByText(/and 6 finished earlier in this sprint/)).toBeTruthy();
  });

  it("switches between board, timeline, activity and summary with the keyboard", () => {
    render(<ProjectWorkspaceDemo />);
    const tabs = () => screen.getAllByRole("tab");
    expect(tabs().map((t) => t.textContent)).toEqual(["Board", "Timeline", "Activity", "Summary"]);

    fireEvent.keyDown(tabs()[0]!, { key: "ArrowRight" });
    expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
    const timeline = screen.getByRole("tabpanel");
    expect(within(timeline).getByText("Milestones")).toBeTruthy();
    expect(within(timeline).getByText(/depends on STK-34 and STK-37/)).toBeTruthy();

    fireEvent.keyDown(tabs()[1]!, { key: "ArrowRight" });
    const activityPanel = screen.getByRole("tabpanel");
    expect(within(activityPanel).getByText("Approval needed")).toBeTruthy();
    expect(within(activityPanel).getAllByRole("listitem").length).toBeGreaterThanOrEqual(
      activity.length,
    );

    fireEvent.keyDown(tabs()[2]!, { key: "End" });
    const summary = screen.getByRole("tabpanel");
    expect(within(summary).getByText(projectSummary.headline)).toBeTruthy();
    expect(within(summary).getByText(projectSummary.basis)).toBeTruthy();
    expect(within(summary).getByRole("img", { name: "9 of 16 tasks done" })).toBeTruthy();
  });
});

describe("ToolCallDemo", () => {
  it("shows the whole governed call, the refusal and every tool family", () => {
    render(<ToolCallDemo />);
    const region = screen.getByRole("group", { name: "ForgeMCP tool call" });
    expect(within(region).getByText("Illustrative demo")).toBeTruthy();
    expect(within(region).getByText("Planned")).toBeTruthy();
    for (const check of toolCall.checks) expect(screen.getByText(check.label)).toBeTruthy();
    expect(screen.getByText(/Approved by/)).toBeTruthy();
    expect(screen.getByText(toolCall.result)).toBeTruthy();
    expect(screen.getByText(toolCall.record)).toBeTruthy();
    expect(screen.getByText(new RegExp(toolCall.denied.reason))).toBeTruthy();
    for (const family of toolFamilies) expect(screen.getByText(family.label)).toBeTruthy();
    expect(region.querySelectorAll("img")).toHaveLength(0);
  });
});

describe("DeployFlowDemo", () => {
  it("rolls back and resets with local state only", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<DeployFlowDemo />);
    const region = screen.getByRole("group", { name: "ForgeDeploy release" });
    expect(within(region).getByText("Illustrative demo")).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Release pipeline" })).getAllByRole("listitem"),
    ).toHaveLength(9);
    expect(screen.getByText("Human approval")).toBeTruthy();
    expect(screen.getByText(/No real infrastructure is involved/)).toBeTruthy();

    const production = screen.getByText("Production").closest("li")!;
    expect(within(production).getByText(release.version)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: `Roll back to ${release.previous}` }));
    expect(screen.getByText("Rolled back in this demo")).toBeTruthy();
    expect(within(production).getByText(release.previous)).toBeTruthy();
    expect(screen.getByText("live again")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /reset demo/i }));
    expect(within(production).getByText(release.version)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("SensorConsole", () => {
  it("describes collection in terms of what is visible, with the gap reported", () => {
    render(<SensorConsole />);
    expect(screen.getByText("Collection status")).toBeTruthy();
    expect(screen.getByText("File open")).toBeTruthy();
    expect(screen.getByText("unsupported")).toBeTruthy();
    expect(screen.getByText(/Visibility limits are reported/)).toBeTruthy();
  });
});

/* Public pages describe capabilities, not how the platform is built. */

const IMPLEMENTATION_TERMS =
  /C\+\+|\beBPF\b|\bBPF\b|libbpf|kprobe|tracepoint|\bcgroups?\b|ring ?buf|\bkernel\b|syscall|\bCMake\b|vcpkg|\bNATS\b|Postgres|NestJS|Fastify|Terraform|OpenTelemetry|Keycloak|gVisor|Firecracker|pgvector|\bRedis\b/i;

/**
 * Lines that may still contain one of the terms, each with its reason. Remove the film entry
 * when the narration is replaced: the transcript must not mention implementation technology.
 */
const ALLOWED: Array<{ file: string; line: RegExp; reason: string }> = [];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|css)$/.test(name) ? [path] : [];
  });
}

describe("capability language", () => {
  it("keeps implementation technology out of the site source", () => {
    const hits: string[] = [];
    for (const path of sourceFiles(srcDir)) {
      const file = relative(srcDir, path);
      readFileSync(path, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!IMPLEMENTATION_TERMS.test(line)) return;
          if (ALLOWED.some((a) => a.file === file && a.line.test(line))) return;
          hits.push(`${file}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
