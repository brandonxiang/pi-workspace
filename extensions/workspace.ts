import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const tuiEntry = fileURLToPath(new URL("../dist-server/tui.mjs", import.meta.url));

export default function workspaceExtension(pi: ExtensionAPI) {
  pi.registerCommand("workspace", {
    description: "Open the pi-workspace terminal UI",
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui") {
        ctx.ui.notify("/workspace requires an interactive Pi terminal.", "error");
        return;
      }
      if (args.trim()) {
        ctx.ui.notify("Usage: /workspace", "error");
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
