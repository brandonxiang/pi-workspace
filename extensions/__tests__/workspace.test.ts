import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import workspaceExtension from "../workspace.js";

vi.mock("node:child_process", () => ({ spawnSync: vi.fn() }));
vi.mock("node:fs", () => ({ existsSync: vi.fn() }));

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
    workspaceExtension({
      registerCommand: (_name, options) => {
        handler = options.handler;
      },
    } as ExtensionAPI);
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
});
