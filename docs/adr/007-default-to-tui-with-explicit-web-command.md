# ADR-007: Default to the TUI and Expose the Web UI Explicitly

## Status

Accepted

## Context

pi-workspace now includes a terminal project and session manager that resumes
sessions in the native Pi CLI. This is the default entry point requested by the
Workspace Operator. Previously, invoking the CLI without a command started the
Web UI, as described in ADR-004.

## Decision

- `pi-workspace` opens the TUI in the caller's working directory.
- `piw` is a second executable name for the same CLI entrypoint.
- `pi-workspace web` and `piw web` start the Web UI.
- The explicit `tui` subcommand remains available.
- `--port` applies to `web`; using it in terminal mode reports how to start the Web UI.
- Help, version, update, and update-check commands remain available through both names.

## Consequences

This intentionally changes the no-command behavior recorded in ADR-004.
Existing Web UI launch commands must add `web`, including commands that pass
`--port`. TUI startup requires only the TUI bundle, without starting an HTTP
server or requiring browser build output.
