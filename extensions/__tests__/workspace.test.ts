import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import workspaceExtension from "../workspace.js";

vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));
vi.mock("node:fs", () => ({ existsSync: vi.fn() }));
const web = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  url: undefined as string | undefined,
}));
vi.mock("../web.js", () => ({
  WorkspaceWebServer: class {
    start = web.start;
    stop = web.stop;
    get url() {
      return web.url;
    }
  },
}));

describe("Pi workspace command", () => {
  const notify = vi.fn();
  const stop = vi.fn();
  const start = vi.fn();
  const requestRender = vi.fn();
  const custom = vi.fn(async (factory) => {
    let result: string | undefined;
    factory({ stop, start, requestRender }, null, null, (value: string | undefined) => {
      result = value;
    });
    return result;
  });
  let handler: (args: string, ctx: ExtensionCommandContext) => Promise<void>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(existsSync).mockReturnValue(true);
    vi.mocked(spawnSync).mockReturnValue({ status: 0 } as never);
    web.start.mockResolvedValue("http://127.0.0.1:8787");
    web.stop.mockResolvedValue(true);
    workspaceExtension({
      on: vi.fn(),
      registerCommand: (_name: string, options: Parameters<ExtensionAPI["registerCommand"]>[1]) => {
        handler = options.handler;
      },
    } as unknown as ExtensionAPI);
  });

  const context = (mode = "tui") =>
    ({ mode, cwd: "/project", ui: { custom, notify } }) as unknown as ExtensionCommandContext;

  it("hands the terminal to the workspace and restores Pi on exit", async () => {
    await handler("", context());
    expect(stop).toHaveBeenCalledOnce();
    expect(spawnSync).toHaveBeenCalledWith(
      process.execPath,
      [expect.stringMatching(/dist-server\/tui\.mjs$/)],
      expect.objectContaining({ cwd: "/project", stdio: "inherit" }),
    );
    expect(start).toHaveBeenCalledOnce();
    expect(requestRender).toHaveBeenCalledWith(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it("restores Pi and reports a launch failure", async () => {
    vi.mocked(spawnSync).mockImplementation(() => {
      throw new Error("launch failed");
    });
    await handler("", context());
    expect(start).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith("launch failed", "error");
  });

  it("rejects noninteractive mode and missing builds", async () => {
    await handler("", context("rpc"));
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("interactive"), "error");
    vi.mocked(existsSync).mockReturnValue(false);
    await handler("", context());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("not built"), "error");
    expect(custom).not.toHaveBeenCalled();
  });

  it("starts, reports and stops the Web UI without taking over the terminal", async () => {
    await handler("web --port 1234", context());
    expect(web.start).toHaveBeenCalledWith(1234);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("http://127.0.0.1:8787"), "info");
    await handler("web stop", context());
    expect(web.stop).toHaveBeenCalledOnce();
    expect(custom).not.toHaveBeenCalled();
    web.url = "http://127.0.0.1:1234";
    await handler("web status", context());
    expect(notify).toHaveBeenCalledWith("Web UI: http://127.0.0.1:1234", "info");
    web.url = undefined;
    await handler("web --port 99999", context());
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("Usage"), "error");
  });

  it("reports Web UI startup failures", async () => {
    web.start.mockRejectedValueOnce(new Error("Port 8787 is already in use."));
    await handler("web", context());
    expect(notify).toHaveBeenCalledWith("Port 8787 is already in use.", "error");
  });
});
