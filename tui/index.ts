import { ProcessTerminal, TuiAltScreen } from "@earendil-works/pi-tui";
import { WorkspaceTuiApp } from "./app.js";
import {
  buildNewSessionCommand,
  buildResumeSessionCommand,
  runPiCommand,
  type PiCommandSpec,
} from "./launcher.js";
import { createInitialState, reconcileProjects } from "./state.js";
import {
  createPiProject,
  deletePiProject,
  deletePiSession,
  loadTuiProjects,
  type TuiProjectItem,
  type TuiSessionItem,
} from "./store.js";

export async function runWorkspaceTui(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("pi-workspace tui requires an interactive terminal (TTY).");
  }

  const initialProjects = await loadTuiProjects();
  const terminal = new ProcessTerminal();
  const tui = new TuiAltScreen(terminal, true, undefined, { mouse: false });

  let runningChild = false;
  let closed = false;

  let resolveExit!: () => void;
  const exitPromise = new Promise<void>((resolve) => {
    resolveExit = resolve;
  });

  const stopAndExit = async () => {
    if (closed) return;
    closed = true;
    await terminal.drainInput(150, 30);
    tui.stop({ preserveScreen: true });
    resolveExit();
  };

  const refreshProjects = async (
    preferredProjectPath?: string | null,
    preferredSessionId?: string | null,
    statusMessage?: { text: string; tone: "info" | "error" } | null,
  ) => {
    try {
      const projects = await loadTuiProjects();
      app.clearPreviewCache();
      const next = reconcileProjects(
        app.getState(),
        projects,
        preferredProjectPath,
        preferredSessionId,
      );
      app.setState({
        ...next,
        statusMessage: statusMessage !== undefined ? statusMessage : next.statusMessage,
      });
    } catch (error) {
      app.setState({
        ...app.getState(),
        statusMessage: {
          text: error instanceof Error ? error.message : "Failed to load Pi sessions",
          tone: "error",
        },
      });
    }
  };

  const launchPiAndReturn = async (
    spec: PiCommandSpec,
    preferredProjectPath: string,
    preferredSessionId?: string | null,
  ) => {
    if (runningChild || closed) return;
    runningChild = true;

    try {
      // Hand off the TTY cleanly to pi CLI
      tui.stop({ preserveScreen: true });
      const result = runPiCommand(spec);

      // Resume TUI and reload latest session state from disk
      tui.start();
      tui.setFocus(app);
      terminal.setTitle("pi-workspace");

      if (result.error) {
        await refreshProjects(preferredProjectPath, preferredSessionId, {
          text: result.error,
          tone: "error",
        });
      } else {
        await refreshProjects(preferredProjectPath, preferredSessionId, {
          text:
            result.exitCode && result.exitCode !== 0
              ? `Returned from pi (exit code ${result.exitCode})`
              : "Returned from pi session",
          tone: "info",
        });
      }
      tui.requestRender(true);
    } finally {
      runningChild = false;
    }
  };

  const app = new WorkspaceTuiApp(createInitialState(initialProjects), {
    getRows: () => terminal.rows,
    requestRender: () => tui.requestRender(),
    actions: {
      onResumeSession: (project: TuiProjectItem, session: TuiSessionItem) => {
        const spec = buildResumeSessionCommand(session.path, session.cwd || project.path);
        void launchPiAndReturn(spec, project.path, session.id);
      },
      onNewSession: (project: TuiProjectItem) => {
        const spec = buildNewSessionCommand(project.path);
        void launchPiAndReturn(spec, project.path, null);
      },
      onCreateProject: (inputPath: string, createDirIfMissing: boolean) => {
        try {
          const created = createPiProject(inputPath, { createDirIfMissing });
          void refreshProjects(created.cwd, created.sessionId, {
            text: `Created project "${created.cwd}"`,
            tone: "info",
          });
        } catch (error) {
          app.setState({
            ...app.getState(),
            statusMessage: {
              text: error instanceof Error ? error.message : "Failed to create project",
              tone: "error",
            },
          });
        }
      },
      onDeleteProject: (project: TuiProjectItem) => {
        try {
          deletePiProject(project);
          void refreshProjects(null, null, {
            text: `Deleted Pi project "${project.name}"`,
            tone: "info",
          });
        } catch (error) {
          app.setState({
            ...app.getState(),
            statusMessage: {
              text: error instanceof Error ? error.message : "Failed to delete project",
              tone: "error",
            },
          });
        }
      },
      onDeleteSession: (project: TuiProjectItem, session: TuiSessionItem) => {
        try {
          deletePiSession(session);
          void refreshProjects(project.path, null, {
            text: `Deleted session from "${project.name}"`,
            tone: "info",
          });
        } catch (error) {
          app.setState({
            ...app.getState(),
            statusMessage: {
              text: error instanceof Error ? error.message : "Failed to delete session",
              tone: "error",
            },
          });
        }
      },
      onRefresh: () => {
        void refreshProjects(undefined, undefined, {
          text: "Refreshed projects and sessions",
          tone: "info",
        });
      },
      onQuit: () => {
        void stopAndExit();
      },
    },
  });

  tui.setLayoutRoot(app);
  tui.setFocus(app);
  tui.start();
  terminal.setTitle("pi-workspace");
  tui.requestRender(true);

  const handleSignal = () => {
    void stopAndExit();
  };
  process.once("SIGTERM", handleSignal);
  process.once("SIGHUP", handleSignal);

  try {
    await exitPromise;
  } finally {
    process.off("SIGTERM", handleSignal);
    process.off("SIGHUP", handleSignal);
  }
}

runWorkspaceTui().catch((error) => {
  console.error(`[pi-workspace tui] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
