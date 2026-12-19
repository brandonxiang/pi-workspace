import { describe, expect, it } from "vite-plus/test";
import {
  computeWindowRange,
  createInitialState,
  formatRelativeTime,
  formatSessionTitle,
  getActiveTarget,
  getSearchResults,
  moveSelection,
  reconcileProjects,
  shortenHomePath,
} from "../state.js";
import type { TuiProjectItem, TuiSessionItem } from "../store.js";

function makeSession(id: string, overrides: Partial<TuiSessionItem> = {}): TuiSessionItem {
  return {
    id,
    path: `/sessions/${id}.jsonl`,
    cwd: "/work/demo",
    firstMessage: `First message for ${id}`,
    messageCount: 4,
    created: new Date("2026-06-01T10:00:00Z"),
    modified: new Date("2026-06-01T12:00:00Z"),
    status: "pending_review",
    ...overrides,
  };
}

function makeProject(name: string, pathStr: string, sessions: TuiSessionItem[]): TuiProjectItem {
  return {
    name,
    path: pathStr,
    latestModified: sessions[0]?.modified ?? new Date(0),
    sessions,
  };
}

describe("tui/state", () => {
  const sampleProjects: TuiProjectItem[] = [
    makeProject("pi-workspace", "/Users/dev/github/pi-workspace", [
      makeSession("s1", { name: "Build TUI launcher", cwd: "/Users/dev/github/pi-workspace" }),
      makeSession("s2", {
        firstMessage: "Fix websocket terminal",
        cwd: "/Users/dev/github/pi-workspace",
      }),
    ]),
    makeProject("blog", "/Users/dev/github/blog", [
      makeSession("s3", { firstMessage: "Draft release post", cwd: "/Users/dev/github/blog" }),
    ]),
  ];

  it("initializes with first project and session selected", () => {
    const state = createInitialState(sampleProjects);
    const active = getActiveTarget(state);

    expect(active.project?.name).toBe("pi-workspace");
    expect(active.session?.id).toBe("s1");
  });

  it("moves selection with wrap-around in sessions and projects panes", () => {
    let state = createInitialState(sampleProjects);

    state = moveSelection(state, 1);
    expect(getActiveTarget(state).session?.id).toBe("s2");

    // wraps to start
    state = moveSelection(state, 1);
    expect(getActiveTarget(state).session?.id).toBe("s1");

    // switch to projects pane and move down
    state = { ...state, focusPane: "projects" };
    state = moveSelection(state, 1);
    expect(getActiveTarget(state).project?.name).toBe("blog");
    expect(getActiveTarget(state).session?.id).toBe("s3");
  });

  it("fuzzy filters across all projects and sessions", () => {
    let state = createInitialState(sampleProjects);
    state = { ...state, searchQuery: "release" };

    const results = getSearchResults(state);
    expect(results).toHaveLength(1);
    expect(results[0]?.project.name).toBe("blog");
    expect(results[0]?.session.id).toBe("s3");
  });

  it("reconciles selection after refresh and respects preferred target", () => {
    const state = createInitialState(sampleProjects);
    const next = reconcileProjects(state, sampleProjects, "/Users/dev/github/blog", "s3");

    expect(next.selectedProjectPath).toBe("/Users/dev/github/blog");
    expect(getActiveTarget(next).session?.id).toBe("s3");
  });

  it("formats titles, relative times, home paths, and viewport windows", () => {
    expect(formatSessionTitle(makeSession("x", { name: "Custom" }))).toBe("Custom");
    expect(formatSessionTitle(makeSession("x", { firstMessage: "" }))).toBe("(New session)");

    const now = new Date("2026-06-01T12:05:00Z");
    expect(formatRelativeTime(new Date("2026-06-01T12:04:40Z"), now)).toBe("just now");
    expect(formatRelativeTime(new Date("2026-06-01T12:00:00Z"), now)).toBe("5m ago");
    expect(formatRelativeTime(new Date("2026-06-01T09:05:00Z"), now)).toBe("3h ago");

    expect(shortenHomePath("/Users/dev/github/app", "/Users/dev")).toBe("~/github/app");
    expect(computeWindowRange(7, 10, 4)).toEqual({ start: 5, end: 9 });
    expect(computeWindowRange(9, 10, 4)).toEqual({ start: 6, end: 10 });
  });
});
