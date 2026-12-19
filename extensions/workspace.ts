import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { WorkspaceWebServer } from "./web.js";

const tuiEntry = fileURLToPath(new URL("../dist-server/tui.mjs", import.meta.url));

export default function workspaceExtension(pi: ExtensionAPI) {
  const web = new WorkspaceWebServer();
  pi.on("session_shutdown", async () => {
    await web.stop();
  });
  pi.registerCommand("workspace", {
    description: "Open the workspace TUI or manage its Web UI",
    handler: async (args, ctx) => {
      const words = args.trim().split(/\s+/).filter(Boolean);
      if (words[0] === "web") {
        if (words.length === 2 && words[1] === "stop") {
          ctx.ui.notify((await web.stop()) ? "Web UI stopped." : "Web UI is not running.", "info");
          return;
        }
        if (words.length === 2 && words[1] === "status") {
          ctx.ui.notify(web.url ? `Web UI: ${web.url}` : "Web UI is not running.", "info");
          return;
        }
        const port =
          words.length === 1
            ? 8787
            : words.length === 3 && words[1] === "--port" && /^\d+$/.test(words[2])
              ? Number(words[2])
              : NaN;
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          ctx.ui.notify("Usage: /workspace web [--port 1-65535] | stop | status", "error");
          return;
        }
        try {
          ctx.ui.notify(`Web UI: ${await web.start(port)}`, "info");
        } catch (error) {
          ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
        }
        return;
      }
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/workspace requires an interactive Pi terminal.", "error");
        return;
      }
      if (args.trim()) {
        ctx.ui.notify("Usage: /workspace [web [--port PORT | stop | status]]", "error");
        return;
      }
      if (!existsSync(tuiEntry)) {
        ctx.ui.notify("pi-workspace TUI is not built. Run npm run build in the package.", "error");
        return;
      }

      const error = await ctx.ui.custom<string | undefined>((tui, _theme, _keys, done) => {
        let message: string | undefined;
        tui.stop();
        try {
          const result = spawnSync(process.execPath, [tuiEntry], {
            cwd: ctx.cwd,
            stdio: "inherit",
            env: process.env,
          });
          if (result.error) message = result.error.message;
          else if (result.status !== 0) {
            message = `pi-workspace exited ${result.signal ? `with signal ${result.signal}` : `with code ${result.status}`}.`;
          }
        } catch (cause) {
          message = cause instanceof Error ? cause.message : String(cause);
        } finally {
          tui.start();
          tui.requestRender(true);
        }
        done(message);
        return { render: () => [], invalidate: () => {} };
      });
      if (error) ctx.ui.notify(error, "error");
    },
  });
}
