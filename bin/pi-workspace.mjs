#!/usr/bin/env node

import { spawn, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, "..");
const pkgPath = resolve(projectRoot, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const cliName = "pi-workspace";
const currentVersion = pkg.version;
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";

// ── Process runner ──

function run(command, args, env = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: "inherit",
      env: { ...process.env, ...env },
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise();
        return;
      }

      reject(new Error(`${command} ${args.join(" ")} exited with code ${code ?? 1}`));
    });
  });
}

// ── Version helpers ──

function parseVersion(version) {
  const parts = version.replace(/^[vV]/, "").split(".");
  return parts.map((part) => {
    const num = Number.parseInt(part, 10);
    return Number.isNaN(num) ? 0 : num;
  });
}

function isNewerVersion(latest, current) {
  const l = parseVersion(latest);
  const c = parseVersion(current);

  for (let i = 0; i < Math.max(l.length, c.length); i++) {
    const lv = l[i] ?? 0;
    const cv = c[i] ?? 0;
    if (lv > cv) return true;
    if (lv < cv) return false;
  }

  return false;
}

// ── Update logic ──

function getPackageManager() {
  // Prefer pnpm if available (project uses pnpm as packageManager),
  // otherwise fall back to npm.
  try {
    execSync("pnpm --version", { stdio: "ignore" });
    return "pnpm";
  } catch {
    return npmCmd;
  }
}

async function fetchLatestVersion() {
  const result = execSync(`${npmCmd} view ${cliName} version`, { encoding: "utf8" });
  return result.trim();
}

function isGloballyInstalled() {
  return __dirname.includes("node_modules") && !__dirname.includes(projectRoot + "/node_modules");
}

/**
 * Recover PNPM_HOME when it is missing from the environment.
 *
 * pnpm >= 10 aborts a global install with `ERR_PNPM_NO_GLOBAL_BIN_DIR` unless it
 * can resolve the global bin directory. That directory is `PNPM_HOME`, which
 * `pnpm setup` exports in an interactive shell — but a CLI launched from a
 * service, GUI launcher, or bare shell will not have it.
 *
 * pnpm installs globals under `<PNPM_HOME>/global/<n>/...`, so this package's
 * own location reveals PNPM_HOME as the prefix before `/global/`.
 */
function inferPnpmHome() {
  const marker = `${sep}global${sep}`;
  const index = __dirname.indexOf(marker);
  return index > 0 ? __dirname.slice(0, index) : null;
}

async function checkForUpdate() {
  try {
    const latest = await fetchLatestVersion();

    if (!isNewerVersion(latest, currentVersion)) {
      console.log(`[${cliName}] You're on the latest version (v${currentVersion}).`);
      return null;
    }

    console.log(`[${cliName}] Update available: v${currentVersion} → v${latest}`);
    return latest;
  } catch (error) {
    throw new Error(
      `Failed to check for updates: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function handleUpdate() {
  const latestVersion = await checkForUpdate();
  if (!latestVersion) return;

  const global = isGloballyInstalled();

  if (global) {
    const pm = getPackageManager();
    const installArgs =
      pm === "pnpm" ? ["add", "-g", `${cliName}@latest`] : ["install", "-g", `${cliName}@latest`];

    // pnpm needs PNPM_HOME for a global install; recover it from the install
    // path when the process was started without `pnpm setup`'s shell exports.
    const env = {};
    if (pm === "pnpm" && !process.env.PNPM_HOME) {
      const pnpmHome = inferPnpmHome();
      if (pnpmHome) env.PNPM_HOME = pnpmHome;
    }

    console.log(
      `[${cliName}] Installing v${latestVersion} via \`${pm} ${installArgs.join(" ")}\`...`,
    );
    await run(pm, installArgs, env);
    console.log(`[${cliName}] Updated to v${latestVersion}.`);
  } else {
    // Local development copy – rebuild from source
    console.log(`[${cliName}] Local development copy detected. Rebuilding...`);
    console.log(`[${cliName}] Pulling latest source...`);
    await run("git", ["pull", "--rebase"]);
    const pm = getPackageManager();
    console.log(`[${cliName}] Installing dependencies...`);
    await run(pm, ["install"]);
    console.log(`[${cliName}] Building...`);
    await run(npmCmd, ["run", "build"]);
    console.log(`[${cliName}] Updated to v${latestVersion}.`);
  }
}

// ── Build guard ──

async function ensureBuild(env) {
  const hasServerBuild = existsSync(resolve(projectRoot, "dist-server", "index.mjs"));
  const hasClientBuild = existsSync(resolve(projectRoot, "dist", "client", "index.html"));

  if (hasServerBuild && hasClientBuild) return;

  const canBuildFromSource =
    existsSync(resolve(projectRoot, "server")) &&
    existsSync(resolve(projectRoot, "client")) &&
    existsSync(resolve(projectRoot, "package.json"));

  if (!canBuildFromSource) {
    throw new Error("Bundled build output is missing from this package.");
  }

  console.log(`[${cliName}] build output not found, running npm run build...`);
  await run(npmCmd, ["run", "build"], env);
}

async function ensureTuiBuild(env) {
  const hasTuiBuild = existsSync(resolve(projectRoot, "dist-server", "tui.mjs"));
  if (hasTuiBuild) return;

  const canBuildFromSource =
    existsSync(resolve(projectRoot, "tui")) && existsSync(resolve(projectRoot, "package.json"));

  if (!canBuildFromSource) {
    throw new Error("Bundled TUI build output is missing from this package.");
  }

  console.log(`[${cliName}] TUI build output not found, running npm run build:server...`);
  await run(npmCmd, ["run", "build:server"], env);
}

// ── CLI ──

const HELP_TEXT = `Usage: ${cliName} [options] [command]

Launch the terminal UI by default. Alias: piw

Options:
  -v, --version    Show the installed version
  --port <number>  Override PORT for the web command
  -h, --help       Show this help message

Commands:
  web                 Start the Web UI at http://127.0.0.1:8787
  tui                 Launch the terminal UI (same as the default command)
  check               Check whether a newer version is available
  update              Check for updates and upgrade to the latest version
  help                Show this help message`;

/** Malformed argv. Printed verbatim, without the `[${cliName}]` prefix. */
class UsageError extends Error {}

/**
 * Parse argv into flags plus one optional positional command.
 *
 * Covers exactly what this CLI exposes: -h/--help, -v/--version,
 * --port <number> (and the `--port=<number>` form), and one [command].
 */
function parseArgv(argv) {
  const options = {};
  const positionals = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "-h" || arg === "--help")
      return { help: true, version: false, options, positionals };
    if (arg === "-v" || arg === "--version")
      return { help: false, version: true, options, positionals };

    if (arg === "--port" || arg.startsWith("--port=")) {
      const value = arg === "--port" ? argv[++i] : arg.slice("--port=".length);

      // A missing value, or the next token being another flag, means the user
      // forgot the port. Fail loudly instead of starting a server with a bogus PORT.
      if (value === undefined || value.startsWith("-")) {
        throw new UsageError("error: option '--port <number>' argument missing");
      }

      options.port = value;
      continue;
    }

    if (arg.startsWith("-")) throw new UsageError(`error: unknown option '${arg}'`);

    positionals.push(arg);
  }

  if (positionals.length > 1) {
    throw new UsageError(
      `error: too many arguments. Expected 1 argument but got ${positionals.length}: ${positionals.join(", ")}.`,
    );
  }

  if (options.port !== undefined && positionals[0] !== "web" && positionals[0] !== "help") {
    throw new UsageError(
      `error: --port is only supported by the web command. Use "${cliName} web --port ${options.port}".`,
    );
  }

  return { help: false, version: false, options, positionals };
}

function printHelp() {
  console.log(HELP_TEXT);
}

async function runCommand(command, options) {
  if (command === "web") {
    const env = options.port ? { PORT: options.port } : {};

    await ensureBuild(env);
    await run(process.execPath, ["dist-server/index.mjs"], {
      ...env,
      NODE_ENV: "production",
    });
    return;
  }

  if (command === undefined || command === "tui") {
    await ensureTuiBuild({});
    const tuiEntry = resolve(projectRoot, "dist-server", "tui.mjs");
    await new Promise((resolvePromise, reject) => {
      const child = spawn(process.execPath, [tuiEntry], {
        cwd: process.cwd(),
        stdio: "inherit",
        env: process.env,
      });
      child.on("error", reject);
      child.on("exit", (code) => {
        if (code === 0 || code === null) {
          resolvePromise();
          return;
        }
        reject(new Error(`TUI exited with code ${code}`));
      });
    });
    return;
  }

  if (command === "help") {
    printHelp();
    return;
  }

  if (command === "check") {
    await checkForUpdate();
    return;
  }

  if (command === "update") {
    await handleUpdate();
    return;
  }

  throw new Error(`Unknown argument: ${command}`);
}

// ── Entry point ──

async function main() {
  let parsed;

  try {
    parsed = parseArgv(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
    return;
  }

  if (parsed.help) {
    printHelp();
    return;
  }

  if (parsed.version) {
    console.log(`v${currentVersion}`);
    return;
  }

  await runCommand(parsed.positionals[0], parsed.options);
}

main().catch((error) => {
  console.error(`[${cliName}] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
