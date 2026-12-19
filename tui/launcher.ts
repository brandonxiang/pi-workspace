import { existsSync } from "node:fs";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";

export interface PiCommandSpec {
  bin: string;
  args: string[];
  cwd: string;
}

export interface LaunchPiResult {
  ok: boolean;
  exitCode: number | null;
  error?: string;
}

export function resolvePiBin(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.PI_BIN?.trim();
  return custom || "pi";
}

export function buildResumeSessionCommand(
  sessionPath: string,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): PiCommandSpec {
  return {
    bin: resolvePiBin(env),
    args: ["--session", sessionPath],
    cwd,
  };
}

export function buildNewSessionCommand(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): PiCommandSpec {
  return {
    bin: resolvePiBin(env),
    args: [],
    cwd,
  };
}

export function runPiCommand(
  spec: PiCommandSpec,
  runner: typeof spawnSync = spawnSync,
): LaunchPiResult {
  if (!existsSync(spec.cwd)) {
    return {
      ok: false,
      exitCode: null,
      error: `Project directory not found: ${spec.cwd}`,
    };
  }

  const result: SpawnSyncReturns<Buffer> = runner(spec.bin, spec.args, {
    cwd: spec.cwd,
    stdio: "inherit",
    env: process.env,
  });

  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return {
        ok: false,
        exitCode: null,
        error: `Could not find "${spec.bin}" in PATH. Install Pi CLI or set PI_BIN.`,
      };
    }
    return {
      ok: false,
      exitCode: null,
      error: result.error.message,
    };
  }

  return {
    ok: result.status === 0,
    exitCode: result.status,
  };
}
