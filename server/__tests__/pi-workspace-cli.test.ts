/// <reference types="node" />

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vite-plus/test";

const cliSource = fileURLToPath(new URL("../../bin/pi-workspace.mjs", import.meta.url));
const repoRoot = resolve(dirname(cliSource), "..");
const fixtureRoots: string[] = [];

function createCliFixture() {
  const fixtureRoot = mkdtempSync(resolve(tmpdir(), "pi-workspace-cli-"));
  const cliPath = resolve(fixtureRoot, "bin/pi-workspace.mjs");
  fixtureRoots.push(fixtureRoot);

  mkdirSync(dirname(cliPath), { recursive: true });
  copyFileSync(cliSource, cliPath);
  symlinkSync(resolve(repoRoot, "node_modules"), resolve(fixtureRoot, "node_modules"), "junction");
  writeFileSync(
    resolve(fixtureRoot, "package.json"),
    JSON.stringify({ name: "pi-workspace", version: "0.3.0", type: "module" }),
  );

  return { fixtureRoot, cliPath };
}

function runCli(...args: string[]) {
  const { fixtureRoot, cliPath } = createCliFixture();

  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: fixtureRoot,
    encoding: "utf8",
  });
}

function runBuiltCli(
  args: string[],
  env: NodeJS.ProcessEnv = {},
  entries: ("index" | "tui")[] = ["index", "tui"],
) {
  const { fixtureRoot, cliPath } = createCliFixture();
  const callerCwd = mkdtempSync(resolve(tmpdir(), "pi-workspace-caller-"));
  fixtureRoots.push(callerCwd);
  mkdirSync(resolve(fixtureRoot, "dist-server"), { recursive: true });
  for (const entry of entries) {
    writeFileSync(
      resolve(fixtureRoot, "dist-server", `${entry}.mjs`),
      `console.log(JSON.stringify({ entry: ${JSON.stringify(entry)}, cwd: process.cwd(), port: process.env.PORT, nodeEnv: process.env.NODE_ENV }));\n`,
    );
  }
  if (entries.includes("index")) {
    mkdirSync(resolve(fixtureRoot, "dist/client"), { recursive: true });
    writeFileSync(resolve(fixtureRoot, "dist/client/index.html"), "<!doctype html>");
  }
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: callerCwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 10_000,
  });
  return { result, callerCwd, fixtureRoot };
}

afterEach(() => {
  for (const fixtureRoot of fixtureRoots.splice(0)) {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

describe("pi-workspace CLI", () => {
  it.each([{ args: [] }, { args: ["tui"] }])(
    "launches the terminal UI in the caller's directory with $args",
    ({ args }) => {
      const { result, callerCwd } = runBuiltCli(args);

      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        entry: "tui",
        cwd: realpathSync(callerCwd),
      });
    },
  );

  it("launches the default TUI without requiring Web build output", () => {
    const { result } = runBuiltCli([], {}, ["tui"]);

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).entry).toBe("tui");
  });

  it.each([{ args: ["web", "--port", "9123"] }, { args: ["--port=9123", "web"] }])(
    "launches the Web UI with an explicit port using $args",
    ({ args }) => {
      const { result, fixtureRoot } = runBuiltCli(args);

      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        entry: "index",
        cwd: realpathSync(fixtureRoot),
        port: "9123",
        nodeEnv: "production",
      });
    },
  );

  it("preserves PORT from the environment when starting the Web UI", () => {
    const { result } = runBuiltCli(["web"], { PORT: "9124" });

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ entry: "index", port: "9124" });
  });

  it.each([{ args: ["--port", "9123"] }, { args: ["tui", "--port=9123"] }])(
    "rejects Web-only options in terminal mode with $args",
    ({ args }) => {
      const { result } = runBuiltCli(args);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain("--port is only supported by the web command");
    },
  );

  it("publishes piw as an alias for the same CLI entrypoint", () => {
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));

    expect(pkg.bin.piw).toBe("bin/pi-workspace.mjs");
    expect(pkg.bin.piw).toBe(pkg.bin["pi-workspace"]);
  });

  it("omits the removed start and build subcommands from help", () => {
    const result = runCli("--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage: pi-workspace [options] [command]");
    expect(result.stdout).not.toContain("pi-workspace start");
    expect(result.stdout).not.toContain("pi-workspace build");
    expect(result.stdout).toContain("tui");
    expect(result.stdout).toContain("web");
    expect(result.stdout).toContain("piw");
    expect(result.stdout).toContain("terminal UI by default");
    expect(result.stdout).toContain("check");
    expect(result.stdout).toContain("update");
  });

  it.each(["start", "build"])("rejects the removed %s subcommand", (command) => {
    const result = runCli(command);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Unknown argument: ${command}`);
  });

  it("keeps the version command available", () => {
    const result = runCli("--version");

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("v0.3.0");
  });

  it("accepts -v as a short alias for --version", () => {
    const result = runCli("-v");

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("v0.3.0");
  });

  it.each([["help"], ["-h"]])("prints help for %s", (...args) => {
    const result = runCli(...args);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage: pi-workspace [options] [command]");
  });

  it.each([["--port", "8787"], ["--port=8787"]])("accepts --port given as %s %s", (...args) => {
    const result = runCli(...args, "help");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage: pi-workspace [options] [command]");
  });

  it("rejects a --port flag with a missing value", () => {
    const result = runCli("--port");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("option '--port <number>' argument missing");
  });

  it("rejects a --port flag whose value is another flag", () => {
    const result = runCli("--port", "--help");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("option '--port <number>' argument missing");
  });

  it("rejects an unknown option", () => {
    const result = runCli("--nope");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unknown option '--nope'");
  });

  it("rejects more than one positional argument", () => {
    const result = runCli("check", "extra");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("too many arguments");
  });
});
