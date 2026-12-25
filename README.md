# pi-workspace

Browse and resume Pi sessions in a terminal workspace, or use a local Web UI
for chat, session history, and a terminal.

[![npm version](https://img.shields.io/npm/v/pi-workspace.svg)](https://www.npmjs.com/package/pi-workspace)

## Install and start

Requires Node.js 22.19.0 or later and the Pi CLI to resume terminal sessions.

```bash
npm install -g pi-workspace
piw                 # terminal workspace
piw web             # Web UI at http://127.0.0.1:8787
piw web --port 8888 # choose a port
```

`pi-workspace` is equivalent to `piw`. In the TUI, use `Tab` to switch panes,
`Enter` to resume a session, `/` to search, and `q` to quit.

## Use inside Pi

The Pi extension is not included in npm version 0.7.0; it will be available in
the next release. Install the package and restart Pi or run `/reload`:

```bash
pi install npm:pi-workspace
```

Run `/workspace` inside Pi to open the TUI. Press `q` to return to the original
session. Run `/workspace web` to start the Web UI in the background,
`/workspace web --port 8888` to choose a port, `/workspace web status` to check
it, and `/workspace web stop` to stop it. The server also stops when the Pi
session shuts down or reloads.

To try a local checkout now, run `npm run build`, then
`pi install /path/to/pi-workspace`.

## Documentation

See the [user guides](https://pi-workspace.brandonxiang.top/#docs) for TUI
shortcuts, Web UI, configuration, and troubleshooting. Project decisions are
recorded in [docs/adr/](docs/adr/) and domain terms in [CONTEXT.md](CONTEXT.md).

The Web UI uses your local Pi configuration and binds to `127.0.0.1`. It has no
authentication of its own. Pi's configured tools may run commands and modify
files, so review your configuration before use.

## Durable runtime (experimental)

Set `PI_WORKSPACE_DURABLE=1` to create new Web UI sessions with the optional
`@earendil-works/pi-durable` runtime. This stores conversation state in SQLite
at `~/.pi/agent/durable/workspace.sqlite` (override with
`PI_WORKSPACE_DURABLE_DB`), keeps answers recoverable across refresh,
disconnect, and server restart, and queues steering/follow-up input while the
agent is busy. Existing Pi Session files remain available to the Pi CLI; clear
the flag to keep using the legacy runtime for new sessions. See
[docs/adr/008-adopt-pi-durable-runtime.md](docs/adr/008-adopt-pi-durable-runtime.md).

## Development

The development toolchain requires Node.js 22.22.2+ on the 22.x line,
24.15.0+ on the 24.x line, or 26+.

```bash
pnpm install
pnpm run dev
pnpm run check
pnpm run test
pnpm run build
```

## Release

`pnpm release` runs checks, creates and pushes a version commit and tag,
publishes to npm, and creates a GitHub Release. Set a `GITHUB_TOKEN` with
release permissions to create the GitHub Release automatically:

```bash
export GITHUB_TOKEN="$(gh auth token)"
pnpm release
```

Without a token, release-it falls back to opening GitHub in a browser.

Built on the [Pi ecosystem](https://github.com/earendil-works/pi) by Earendil Works.
