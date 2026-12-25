# ADR-008: Adopt `@earendil-works/pi-durable` as an Optional Runtime

## Status

Accepted

## Date

2026-07-17

## Context

Pi Sessions previously relied on in-process `AgentSession` instances and JSONL
session files managed by `@earendil-works/pi-coding-agent`. That works well for
interactive CLI/TUI use, but the Web UI had two gaps:

- refreshing, disconnecting, or restarting the server could lose the state of an
  in-flight answer because the live agent lived only in memory
- sending additional messages or steering while the agent was busy needed a
  client-side follow-up drain loop and did not durably queue input on the server

`@earendil-works/pi-durable` provides a durable conversation runtime with
SQLite-backed transcripts, live progress documents, watch streams, and durable
queued submissions (steering and follow-ups). It is still experimental, and
existing Pi Session files must remain usable by the Pi CLI, so replacing the
legacy runtime unconditionally would be risky.

## Decision

Integrate `@earendil-works/pi-durable` as a **parallel, opt-in runtime** behind
`PI_WORKSPACE_DURABLE=1`. The existing `@earendil-works/pi-coding-agent` path
remains the default.

- **Storage**: durable conversations live in SQLite at
  `~/.pi/agent/durable/workspace.sqlite` (override with
  `PI_WORKSPACE_DURABLE_DB`). A sidecar `<db>.sessions.json` maps the existing
  Pi Session UUIDs to durable conversation IDs and stores the workspace `cwd`,
  session name, and last selected model. Legacy JSONL session files are never
  rewritten, so the Pi CLI can still resume them.
- **HTTP/SSE contract**: keep the existing endpoints and streaming event shapes
  (`delta`, `thinking`, `tool_start`, `tool_delta`, `tool_end`, `done`,
  `error`). New client code only adds:
  - `POST /api/chat/follow-up` to enqueue a durable follow-up while busy
  - `GET /api/pi-sessions/:sessionId/stream` to attach a watch SSE stream to an
    active durable session after a refresh or reconnect (returns `204` when idle)
- **Conversation mapping**: map durable transcript entries back to the existing
  history model (`pi.user`/`workspace.steering` → user/steering,
  `pi.assistant` → assistant/thinking/tool calls, `pi.tool-result` → tool,
  `pi.compaction`/`pi.reset` → summary). Steering entries use the custom entry
  kind `workspace.steering`.
- **Live streaming**: derive deltas from `pi.live.generation.message` while a
  generation runs, and emit `done` from the settled submission answer for chat
  or from newly committed `pi.assistant` entries for a watch stream.
- **Busy input**: durable chat submits through the conversation inbox. Steering
  uses `whenBusy: "steer"`; follow-ups use `whenBusy: "followUp"`. The client
  skips its legacy local follow-up drain when the session detail reports
  `runtime: "durable"`.
- **MVP scope**: durable sessions have no tools registered in the MVP, matching
  the existing online chat's tool-off default. Server-side auth/model resolution
  still uses `createLocalModelRegistry()`, so provider keys stay on the server.
- **Local actions**: `/session`, `/name`, `/export`, and `/compact` have durable
  implementations; compaction uses `conversation.compact()` and waits for the
  summarizing submission.
- **Lifecycle**: runtime initialization calls `harness.resume()` so runs left
  unfinished by a previous server process continue. `SIGTERM` closes the harness
  before exit.

## Alternatives Considered

### Replace the existing runtime outright

- Pros: one implementation and no dual-path code.
- Cons: breaks existing session files/CLI workflows and makes rollback hard.
- Rejected: the durable runtime is experimental and the repo still needs the
  legacy runtime for old Pi Sessions.

### Store durable sessions as JSONL

- Pros: one storage format.
- Cons: the durable runtime relies on SQLite transactions and deferred live
  progress commits for crash recovery and multi-watch behavior.
- Rejected: SQLite is the supported local backend for `pi-durable`.

### Keep the client-side follow-up drain

- Pros: fewer server changes.
- Cons: a browser refresh or disconnect loses queued messages, and streaming
  has no server-side recovery.
- Rejected: durable queuing and watch recovery are the point of the integration.

## Consequences

### Positive

- In-progress answers survive refresh/disconnect; completed answers survive
  server restarts and are restored from the durable transcript.
- Steering and follow-up input is durably queued while busy instead of living
  only in client state.
- Existing Pi CLI sessions and the default runtime are untouched when the flag
  is off.
- The current API/SSE protocol and UI remain compatible.

### Negative

- Two session runtimes and two local-action implementations must be maintained.
- Enabling durable sessions changes the storage location for new Web UI
  sessions; the legacy JSONL catalog still needs to be merged into project and
  sidebar views.
- `pi-durable` is experimental; its API may change in future releases.

### Follow-up Notes

- Tools remain disabled in durable sessions; enabling them requires workspace
  isolation, authentication, and permission prompts first.
- If the durable runtime stabilizes, consider migrating new session creation
  to it by default and eventually offering an explicit legacy import path.
