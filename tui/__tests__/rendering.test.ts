import { stripTerminalSequences, TuiAltScreen, type Terminal } from "@earendil-works/pi-tui";
import xterm from "@xterm/xterm";
import { describe, expect, it, vi } from "vite-plus/test";
import { WorkspaceTuiApp } from "../app.js";
import { createInitialState } from "../state.js";
import type { TuiProjectItem } from "../store.js";

describe("TUI terminal rendering", () => {
  it("repaints multiline previews, project switches, and resizes without leaving stale rows", async () => {
    const emulator = new xterm.Terminal({ cols: 120, rows: 32, allowProposedApi: true });
    const terminal: Terminal = {
      get columns() {
        return emulator.cols;
      },
      get rows() {
        return emulator.rows;
      },
      kittyProtocolActive: false,
      start: vi.fn(),
      stop: vi.fn(),
      drainInput: () => Promise.resolve(),
      write: (text) => emulator.write(text),
      moveBy: vi.fn(),
      hideCursor: vi.fn(),
      showCursor: vi.fn(),
      clearLine: vi.fn(),
      clearFromCursor: vi.fn(),
      clearScreen: vi.fn(),
      setTitle: vi.fn(),
      setProgress: vi.fn(),
      setProgramStatus: vi.fn(),
    };
    const projects: TuiProjectItem[] = ["alpha", "beta"].map((name) => ({
      name,
      path: `/work/${name}`,
      latestModified: new Date("2026-06-01T12:00:00Z"),
      sessions: [
        {
          id: name,
          path: `/nonexistent/${name}.jsonl`,
          cwd: `/work/${name}`,
          name: `${name} session`,
          firstMessage: name === "alpha" ? "多行\n".repeat(24) : "Single line",
          messageCount: 1,
          created: new Date("2026-06-01T12:00:00Z"),
          modified: new Date("2026-06-01T12:00:00Z"),
          status: "pending_review",
        },
      ],
    }));
    const tui = new TuiAltScreen(terminal, false, undefined, { mouse: false });
    const app = new WorkspaceTuiApp(createInitialState(projects), {
      getRows: () => terminal.rows,
      requestRender: () => tui.requestRender(),
      actions: {
        onResumeSession: vi.fn(),
        onNewSession: vi.fn(),
        onCreateProject: vi.fn(),
        onDeleteProject: vi.fn(),
        onDeleteSession: vi.fn(),
        onRefresh: vi.fn(),
        onQuit: vi.fn(),
      },
    });
    tui.setLayoutRoot(app);
    tui.setFocus(app);
    tui.start();

    const verifyScreen = async () => {
      tui.renderNow();
      await new Promise<void>((resolve) => emulator.write("", resolve));
      const actual = Array.from({ length: emulator.rows }, (_, row) =>
        emulator.buffer.active.getLine(row)!.translateToString(true).trimEnd(),
      );
      const expected = app
        .render(emulator.cols)
        .map((line) => stripTerminalSequences(line).trimEnd());
      expect(actual).toEqual(expected);
    };

    try {
      await verifyScreen();
      app.handleInput("\t");
      for (const key of ["j", "k", "j"]) {
        app.handleInput(key);
        await verifyScreen();
      }
      for (const [columns, rows] of [
        [80, 24],
        [180, 40],
        [60, 20],
      ] as const) {
        emulator.resize(columns, rows);
        await verifyScreen();
      }
    } finally {
      tui.stop({ preserveScreen: true });
      await new Promise<void>((resolve) => emulator.write("", resolve));
      emulator.dispose();
    }
  });
});
