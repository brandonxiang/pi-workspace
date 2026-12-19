import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vite-plus/test";
import { WorkspaceTuiApp } from "../app.js";
import { createInitialState } from "../state.js";
import type { TuiProjectItem } from "../store.js";

function makeFixtureProjects(): TuiProjectItem[] {
  return [
    {
      name: "pi-workspace",
      path: "/Users/dev/github/pi-workspace",
      latestModified: new Date("2026-06-01T12:00:00Z"),
      sessions: [
        {
          id: "sess-1",
          path: "/nonexistent/sess-1.jsonl",
          cwd: "/Users/dev/github/pi-workspace",
          name: "TUI Feature",
          firstMessage: "Build TUI launcher",
          messageCount: 12,
          created: new Date("2026-06-01T10:00:00Z"),
          modified: new Date("2026-06-01T12:00:00Z"),
          status: "in_progress",
        },
      ],
    },
  ];
}

function createTestApp(projects = makeFixtureProjects()) {
  const actions = {
    onResumeSession: vi.fn(),
    onNewSession: vi.fn(),
    onCreateProject: vi.fn(),
    onDeleteProject: vi.fn(),
    onDeleteSession: vi.fn(),
    onRefresh: vi.fn(),
    onQuit: vi.fn(),
  };
  const app = new WorkspaceTuiApp(createInitialState(projects), {
    getRows: () => 24,
    requestRender: vi.fn(),
    homeDir: "/Users/dev",
    actions,
  });
  return { app, actions };
}

describe("tui/app", () => {
  it("keeps multiline session text on one physical row in lists and previews", () => {
    const projects = makeFixtureProjects();
    projects[0]!.sessions[0]!.name = "Session\n标题";
    projects[0]!.sessions[0]!.firstMessage = "第一行\n第二行\r\n\t第三行";
    const { app } = createTestApp(projects);

    for (const width of [100, 220]) {
      const lines = app.render(width);
      expect(lines).toHaveLength(24);
      for (const line of lines) {
        expect(line).not.toMatch(/[\r\n\t]/);
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
      const text = lines.map(stripTerminalSequences).join("\n");
      expect(text).toContain("Session 标题");
      expect(text).toContain("First: 第一行 第二行 第三行");
    }
  });

  it("displays message text without executing embedded terminal controls", () => {
    const projects = makeFixtureProjects();
    projects[0]!.sessions[0]!.firstMessage = "提示 \x1b[31m红色\x1b[0m\x1b[2J\x1b[H 继续\b";
    const { app } = createTestApp(projects);
    const screen = app.render(120).join("\n");

    expect(screen).not.toContain("\x1b[2J");
    expect(screen).not.toContain("\x1b[H");
    expect(screen).not.toContain("\b");
    expect(stripTerminalSequences(screen)).toContain("First: 提示 红色 继续");
  });

  it.each([
    { protocol: "legacy", deleteKey: "d", confirmKey: "y" },
    { protocol: "CSI-u", deleteKey: "\x1b[100u", confirmKey: "\x1b[121u" },
    { protocol: "Kitty press", deleteKey: "\x1b[100;1:1u", confirmKey: "\x1b[121;1:1u" },
    { protocol: "modifyOtherKeys", deleteKey: "\x1b[27;1;100~", confirmKey: "\x1b[27;1;121~" },
  ])("confirms session deletion with $protocol keys", ({ deleteKey, confirmKey }) => {
    const { app, actions } = createTestApp();

    app.handleInput(deleteKey);
    expect(app.getState().modal.kind).toBe("confirm-delete-session");
    expect(actions.onDeleteSession).not.toHaveBeenCalled();
    expect(app.render(100).some((line) => line.includes("Delete Pi Session"))).toBe(true);

    // Enter must never confirm a destructive action accidentally.
    app.handleInput("\r");
    expect(actions.onDeleteSession).not.toHaveBeenCalled();

    app.handleInput(confirmKey);
    expect(actions.onDeleteSession).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: "pi-workspace" }),
      expect.objectContaining({ id: "sess-1" }),
    );
    expect(app.getState().modal.kind).toBe("none");
  });

  it.each(["n", "N", "\x1b[110u", "\x1b[110;2u", "\x1b"])(
    "cancels deletion with %j without deleting a session",
    (cancelKey) => {
      const { app, actions } = createTestApp();
      app.handleInput("d");
      app.handleInput(cancelKey);

      expect(app.getState().modal.kind).toBe("none");
      expect(actions.onDeleteSession).not.toHaveBeenCalled();
      expect(actions.onDeleteProject).not.toHaveBeenCalled();
    },
  );

  it.each(["D", "\x1b[100;2u", "\x1b[100:68;2u", "\x1b[27;2;68~"])(
    "opens project deletion with Shift+D encoded as %j",
    (deleteKey) => {
      const { app, actions } = createTestApp();
      app.handleInput(deleteKey);
      expect(app.getState().modal.kind).toBe("confirm-delete-project");
      expect(actions.onDeleteProject).not.toHaveBeenCalled();

      app.handleInput("\x1b[121u");
      expect(actions.onDeleteProject).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: "pi-workspace" }),
      );
    },
  );

  it("deletes the focused project with lowercase d after switching panes", () => {
    const { app, actions } = createTestApp();
    app.handleInput("\t");
    app.handleInput("d");

    expect(app.getState().modal.kind).toBe("confirm-delete-project");
    app.handleInput("y");
    expect(actions.onDeleteProject).toHaveBeenCalledOnce();
    expect(actions.onDeleteSession).not.toHaveBeenCalled();
  });

  it("renders every line within the requested viewport width", () => {
    const actions = {
      onResumeSession: vi.fn(),
      onNewSession: vi.fn(),
      onCreateProject: vi.fn(),
      onDeleteProject: vi.fn(),
      onDeleteSession: vi.fn(),
      onRefresh: vi.fn(),
      onQuit: vi.fn(),
    };
    const app = new WorkspaceTuiApp(createInitialState(makeFixtureProjects()), {
      getRows: () => 24,
      requestRender: vi.fn(),
      homeDir: "/Users/dev",
      actions,
    });

    for (const width of [60, 100, 140]) {
      const lines = app.render(width);
      expect(lines).toHaveLength(24);
      for (const line of lines) {
        expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
    }
  });

  it("triggers resume on Enter, delete confirmation on d/D, and quit on q", () => {
    const actions = {
      onResumeSession: vi.fn(),
      onNewSession: vi.fn(),
      onCreateProject: vi.fn(),
      onDeleteProject: vi.fn(),
      onDeleteSession: vi.fn(),
      onRefresh: vi.fn(),
      onQuit: vi.fn(),
    };
    const app = new WorkspaceTuiApp(createInitialState(makeFixtureProjects()), {
      getRows: () => 24,
      requestRender: vi.fn(),
      homeDir: "/Users/dev",
      actions,
    });

    // Enter resumes selected session
    app.handleInput("\r");
    expect(actions.onResumeSession).toHaveBeenCalledTimes(1);

    // D opens delete project modal, y confirms
    app.handleInput("D");
    expect(app.getState().modal.kind).toBe("confirm-delete-project");
    app.handleInput("y");
    expect(actions.onDeleteProject).toHaveBeenCalledTimes(1);
    expect(app.getState().modal.kind).toBe("none");

    // n starts a new session
    app.handleInput("n");
    expect(actions.onNewSession).toHaveBeenCalledTimes(1);

    // q quits
    app.handleInput("q");
    expect(actions.onQuit).toHaveBeenCalledTimes(1);
  });

  it("switches into search mode with / and filters sessions", () => {
    const actions = {
      onResumeSession: vi.fn(),
      onNewSession: vi.fn(),
      onCreateProject: vi.fn(),
      onDeleteProject: vi.fn(),
      onDeleteSession: vi.fn(),
      onRefresh: vi.fn(),
      onQuit: vi.fn(),
    };
    const app = new WorkspaceTuiApp(createInitialState(makeFixtureProjects()), {
      getRows: () => 24,
      requestRender: vi.fn(),
      homeDir: "/Users/dev",
      actions,
    });

    app.handleInput("/");
    expect(app.getState().searchActive).toBe(true);
    app.handleInput("T");
    app.handleInput("U");
    app.handleInput("I");
    expect(app.getState().searchQuery).toBe("TUI");

    const lines = app.render(100);
    expect(lines.some((line) => line.includes("SEARCH RESULTS (1)"))).toBe(true);

    app.handleInput("\x1b");
    expect(app.getState().searchActive).toBe(false);
    expect(app.getState().searchQuery).toBe("");
  });
});
