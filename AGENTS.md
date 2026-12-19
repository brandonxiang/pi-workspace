# Agent Notes

## Project Goal

Build and maintain a local Pi workspace backed by `@earendil-works/pi-coding-agent`
as an SDK dependency. `pi-workspace` and `piw` open the TUI by default;
`pi-workspace web` and `piw web` start the browser UI.

## Development Commands

The development toolchain requires Node.js 22.22.2+ on 22.x, 24.15.0+ on 24.x,
or 26+.

- Install dependencies: `pnpm install`
- Run static checks (format + lint + type): `pnpm run check`
- Start local dev server (rebuild with `vp pack`, then restart): `pnpm run dev`
- Run tests: `pnpm run test`
- Typecheck (client + server): `pnpm run typecheck`
- Build client + server: `pnpm run build`
- Production Web UI after build: `pnpm start`

`pnpm run check` type-checks through the Oxlint type-aware path (`tsrs-lint`),
because `lint.options.typeAware` and `typeCheck` are both enabled in
`vite.config.ts`. `pnpm run typecheck` runs `tsrs` and stays in `pnpm run build`
as the authoritative pre-publish gate.

## Key Files

- `dev.mjs` — Dev server launcher: watches `server/`, rebuilds with `vp pack`,
  then restarts the server once the port is free
- `vite.config.ts` — Vite + Vite+ config: client build, the `pack` block that
  builds the server bundle, and the lint/fmt/test settings
- `server/http/` — In-repo HTTP layer: routing, JSON body parsing, `reply`
  helpers, static file serving, and the SPA fallback (see ADR-003)

## Implementation Rules

- Place unit tests in the `__tests__/` subdirectory of the directory containing
  the code under test.
- Keep API keys on the server. Do not expose model provider keys in frontend code.
- Server auth should read local Pi credentials from `~/.pi/agent/auth.json` by default,
  with `.env` provider keys as runtime overrides.
- Use `@earendil-works/pi-coding-agent` for agent sessions; do not replace it with
  direct provider calls unless the user explicitly asks.
- Default online sessions should not enable shell or file mutation tools.
- If enabling tools later, add explicit authentication, workspace isolation, and
  permission prompts first.
- Preserve streaming behavior over `/api/chat`; the UI should show deltas while
  the agent is responding.

## Agent skills

### Issue tracker

Issues are tracked as GitHub issues, and external PRs are also treated as a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses default label names (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout — one CONTEXT.md + docs/adr/ at the repo root. See `docs/agents/domain.md`.

## Verification

Before handing off changes, run:

```bash
npm run build
```

For UI changes, also start `npm run dev` and verify the page in a browser.
Default to using `agent-browser` for browser-based verification unless the user
explicitly requests a different verification approach.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs from `vite-plus/test`, for example `import { describe, expect, it } from 'vite-plus/test'`, not from `vitest`. A single `vite-plus` install provides them.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
