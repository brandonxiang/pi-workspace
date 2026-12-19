import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SpawnSyncReturns } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  buildNewSessionCommand,
  buildResumeSessionCommand,
  resolvePiBin,
  runPiCommand,
} from "../launcher.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("tui/launcher", () => {
  it("resolves pi binary with PI_BIN override", () => {
    expect(resolvePiBin({})).toBe("pi");
    expect(resolvePiBin({ PI_BIN: "/custom/bin/pi" })).toBe("/custom/bin/pi");
  });

  it("builds resume and new session commands", () => {
    expect(buildResumeSessionCommand("/sessions/a.jsonl", "/work/proj", {})).toEqual({
      bin: "pi",
      args: ["--session", "/sessions/a.jsonl"],
      cwd: "/work/proj",
    });

    expect(buildNewSessionCommand("/work/proj", { PI_BIN: "my-pi" })).toEqual({
      bin: "my-pi",
      args: [],
      cwd: "/work/proj",
    });
  });

  it("returns error when target cwd does not exist", () => {
    const res = runPiCommand({
      bin: "pi",
      args: ["--session", "/tmp/x.jsonl"],
      cwd: "/definitely/does/not/exist/pi-workspace-test",
    });

    expect(res.ok).toBe(false);
    expect(res.error).toContain("Project directory not found");
  });

  it("invokes runner with stdio inherit and reports ENOENT clearly", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pi-tui-launch-"));
    tempDirs.push(dir);

    const mockRunner = vi.fn().mockReturnValue({
      pid: 1,
      output: [],
      stdout: Buffer.alloc(0),
      stderr: Buffer.alloc(0),
      status: null,
      signal: null,
      error: Object.assign(new Error("spawn pi ENOENT"), { code: "ENOENT" }),
    } satisfies SpawnSyncReturns<Buffer>);

    const res = runPiCommand(
      { bin: "pi", args: ["--session", "/tmp/a.jsonl"], cwd: dir },
      mockRunner as unknown as typeof import("node:child_process").spawnSync,
    );

    expect(mockRunner).toHaveBeenCalledWith(
      "pi",
      ["--session", "/tmp/a.jsonl"],
      expect.objectContaining({ cwd: dir, stdio: "inherit" }),
    );
    expect(res.ok).toBe(false);
    expect(res.error).toContain('Could not find "pi" in PATH');
  });
});
