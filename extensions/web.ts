import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const entry = fileURLToPath(new URL("../dist-server/index.mjs", import.meta.url));
const client = fileURLToPath(new URL("../dist/client/index.html", import.meta.url));

export class WorkspaceWebServer {
  private child: ChildProcess | undefined;
  private address: string | undefined;

  get url() {
    return this.address;
  }

  async start(port: number): Promise<string> {
    if (this.child) throw new Error("Web UI is already running or starting.");
    if (!existsSync(entry) || !existsSync(client)) {
      throw new Error("Web UI is not built. Run npm run build in the package.");
    }

    const child = spawn(process.execPath, [entry], {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production", PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.once("exit", () => {
      if (this.child === child) {
        this.child = undefined;
        this.address = undefined;
      }
    });

    return new Promise((resolve, reject) => {
      let output = "";
      let settled = false;
      const timer = setTimeout(() => {
        child.kill();
        finish(new Error("Web UI did not start within 10 seconds."));
      }, 10_000);
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else {
          this.address = `http://127.0.0.1:${port}`;
          resolve(this.address);
        }
      };
      child.stdout?.on("data", (data: Buffer) => {
        output = (output + data.toString()).slice(-4000);
        if (output.includes(`My Pi server listening on http://127.0.0.1:${port}`)) finish();
      });
      child.stderr?.on("data", (data: Buffer) => {
        output = (output + data.toString()).slice(-4000);
      });
      child.once("error", (error) => {
        if (this.child === child) this.child = undefined;
        finish(error);
      });
      child.once("exit", () => {
        finish(
          new Error(
            output.includes("EADDRINUSE") || output.includes("is in use")
              ? `Port ${port} is already in use.`
              : `Web UI exited before starting${output.trim() ? `: ${output.trim()}` : "."}`,
          ),
        );
      });
    });
  }

  async stop(): Promise<boolean> {
    const child = this.child;
    if (!child) return false;
    this.address = undefined;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill("SIGTERM");
    });
    return true;
  }
}
