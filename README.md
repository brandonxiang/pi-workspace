# pi-workspace

**Your Pi sessions, in one focused workspace.**

`pi-workspace` is a local workspace for Pi Agent sessions. Run `pi-workspace`
or its short alias `piw` to browse projects and sessions in the terminal, then
resume a session in the native Pi CLI. Run `piw web` for browser-based agent
dialogue, session history, and a live terminal around the same Session and Workspace.

It runs on your machine and uses your existing Pi setup. The optional Web UI
binds to `127.0.0.1`.

[![npm version](https://img.shields.io/npm/v/pi-workspace.svg)](https://www.npmjs.com/package/pi-workspace)

## Highlights

| Surface         | What it gives you                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **TUI**         | Keyboard-first project and session navigation, fuzzy search, previews, and native Pi session resume                      |
| **Dialogue**    | Streaming responses, multi-turn conversations, image attachments for vision models, and model selection                  |
| **Sessions**    | Browse local Pi session history, resume any session, and deep-link straight back to it                                   |
| **Terminal**    | A full xterm.js terminal whose shell starts in the Session's Workspace with the `pi` CLI already pointed at that session |
| **Local-first** | Reads your existing Pi auth and models; the server listens on `127.0.0.1` only                                           |

### Terminal UI

`pi-workspace` and `piw` launch the terminal UI by default. `pi-workspace tui`
remains available as an explicit alias.

- `Tab` switches between Projects and Sessions; arrows or `j`/`k` move selection.
- `Enter` resumes a session in the native Pi CLI and returns to the list on exit.
- `/` searches, `n` starts a session, and `N` creates a project.
- `d` opens deletion confirmation for the focused item; `y` confirms and `n`/`Esc` cancels.
- `p` toggles previews, `r` refreshes, and `q` quits.

### Web chat mode

The default view in `piw web`. The right-hand panel is a conversational chat interface with
streaming assistant responses, multi-turn conversations, image attachment, and
model selection. Pi session history from your local `~/.pi/agent/sessions/` is
listed in the sidebar — select any session to browse its full message history
and continue the conversation.

- Streaming assistant responses over Server-Sent Events
- Model selection across every provider your Pi setup exposes
- Editable system prompt
- Image attachments, validated against the model's declared capabilities
- Pi session browsing, creation, and continuation
- Deep-linkable views such as `/sessions/<sessionId>?panel=chat`

### Web terminal mode

Switch the right-hand panel to a full web terminal. A shell starts in the
selected Pi session's project directory and launches the `pi` CLI into that
session.

- xterm.js with a VS Code-inspired dark theme
- Auto-fit to the panel size
- Server-side PTY via `node-pty`, transported over WebSocket
- Deep-linkable views such as `/sessions/<sessionId>?panel=terminal`

Switch between them in **Settings → Mode → Chat mode / Terminal mode**.

## Quick start

Install globally with npm:

```bash
npm install -g pi-workspace
piw
```

Or use the install script, which installs Node.js when missing (via Homebrew on
macOS, or your system package manager on Linux) and then installs the CLI
globally with npm:

```bash
curl -fsSL https://pi-workspace.brandonxiang.top/install.sh | bash
```

Both `pi-workspace` and `piw` open the terminal UI. To start the Web UI instead:

```bash
piw web
```

Then open <http://127.0.0.1:8787>. Use `piw web --port 8888` for a different port.

### Use inside Pi

The Pi extension is not included in npm version 0.7.0; it will be available in
the next release. To try it now, use the local checkout instructions below.

Install the Pi package and restart Pi (or run `/reload`):

```bash
pi install npm:pi-workspace
```

Run `/workspace` inside Pi to open the workspace TUI. Quit the workspace with
`q` to return to the original Pi session. For a local checkout, run
`npm run build` first, then install it with `pi install /path/to/pi-workspace`.

```bash
pi-workspace --help    # show all options
pi-workspace update    # upgrade to the latest release
pi-workspace check     # check whether a newer release exists
```

### Use your existing Pi setup

There is nothing to configure if you already use Pi locally. The Web UI server reads:

| Source                     | Provides                                   |
| -------------------------- | ------------------------------------------ |
| `~/.pi/agent/auth.json`    | Pi credentials                             |
| `~/.pi/agent/models.json`  | Custom model definitions                   |
| `~/.pi/agent/sessions/`    | Pi session history                         |
| `~/.commandcode/auth.json` | Command Code CLI credentials, when present |

When Command Code credentials are found, the server fetches live models from
`https://api.commandcode.ai/provider/v1/models` and registers them under the
`commandcode` provider. Provider keys can also be supplied as runtime
environment variables.

To change the Web UI port, pass `--port` or set `PORT` in the shell:

```bash
piw web --port 8888
PORT=8888 piw web
```

## Development

Use Node.js 22.22.2+ on the 22.x line, 24.15.0+ on the 24.x line, or 26+ for the
development toolchain.

```bash
pnpm install
pnpm run dev      # dev server with hot reload
pnpm run check    # format, lint, and type checks
pnpm run test     # unit and integration tests
pnpm run build    # typecheck, then build client and server
pnpm start        # run the production Web UI
```

Standalone type checks and the website build use [tsrs](https://github.com/oxc-project/tsrs).
`pnpm run check` uses the `tsrs-lint` backend bundled with Vite+; a direct
`typescript` dependency is not required.

## Architecture

The Web UI and the API are served from a single process on a single port.

- `tui/` — terminal project and session management, with native Pi CLI session resume.
- `client/` — React UI, built with Vite and Ant Design X.
- `server/index.ts` — wires API routes to the HTTP layer and owns the Pi
  Coding Agent SDK integration.
- `server/http/` — the HTTP layer: routing, JSON body parsing, `reply` helpers,
  static file serving, and the SPA fallback.
- `shared/` — slash-command logic used by both client and server.

Some decisions that shape the code:

- **Navigation** uses the History API directly. `/sessions/:sessionId` carries
  Session identity in the pathname, and `panel=chat|terminal` carries panel mode
  in the query string. See
  [ADR-001](docs/adr/001-pi-session-routing.md).
- **Transport** is Server-Sent Events for dialogue deltas and a WebSocket for
  the terminal PTY. The backend holds one `AgentSession` per browser session and
  streams `message_update` deltas as they arrive.
- **HTTP** is a small in-repo layer rather than a framework, so API routes are
  matched ahead of the client-serving fallback by construction. See
  [ADR-003](docs/adr/003-replace-fastify-with-in-repo-http-layer.md).
- **The server bundle** is built with `vp pack` (tsdown). See
  [ADR-005](docs/adr/005-build-server-bundle-with-vp-pack.md).

## Security

Web dialogue sessions currently use the Pi SDK's configured or default tools,
which can include shell commands and file changes. Terminal mode runs the native
Pi CLI with its own tools. Review your Pi configuration before using either.
The server binds to `127.0.0.1` and has no authentication of its own; do not
expose it to a network you do not control.

## Packaging and release

The npm package ships as a CLI with the TUI, API server, and browser assets:

- `pnpm release` runs the test and build checks, prompts for the next version,
  creates the release commit and Git tag, pushes them, publishes to npm, and
  creates a GitHub Release.
- Publishing runs `prepack`, which builds `dist/client` and `dist-server`.
- The tarball contains only the CLI entrypoint and built runtime assets.
- `pi-workspace` and `piw` start the bundled TUI from `dist-server/tui.mjs`.
- `pi-workspace web` and `piw web` start the bundled server from `dist-server/index.mjs`.

To create the GitHub Release automatically, provide a `GITHUB_TOKEN` with
permission to create releases. If you use the GitHub CLI, you can run:

```bash
export GITHUB_TOKEN="$(gh auth token)"
pnpm release
```

Without a token, release-it falls back to opening GitHub in a browser to create
the release.

## Documentation

- [User guides](https://pi-workspace.brandonxiang.top/#docs) — installation, TUI, Web UI, and configuration.
- [CONTEXT.md](CONTEXT.md) — the project's domain vocabulary.
- [docs/adr/](docs/adr/) — architecture decision records.

## Attribution

Built on the public Pi ecosystem by Earendil Works:
<https://github.com/earendil-works/pi>.
