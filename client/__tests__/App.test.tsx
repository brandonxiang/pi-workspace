// @vitest-environment jsdom

import React from "react";
import { act } from "react-dom/test-utils";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PiHistoryMessage } from "../types";

const mockState = vi.hoisted(() => ({
  projects: [] as Array<{
    name: string;
    path: string;
    sessions: Array<{
      id: string;
      name: string;
      firstMessage: string;
      messageCount: number;
      created: string;
      modified: string;
      status: string;
    }>;
  }>,
  sessionDetail: null as {
    session: {
      id: string;
      name: string;
      cwd: string;
      projectName: string;
      created: string;
      modified: string;
      status?: string;
    };
    messages: PiHistoryMessage[];
  } | null,
  pendingChatPromise: null as Promise<Response> | null,
}));

vi.mock("@ant-design/x/es/x-provider", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@ant-design/x/es/bubble", () => {
  function BubbleList({
    items,
  }: {
    items: Array<{
      key: string | number;
      role: string;
      header?: React.ReactNode;
      content?: React.ReactNode;
    }>;
  }) {
    return (
      <div className="ant-bubble-list-scroll-box" data-testid="bubble-list">
        <div className="ant-bubble-list-scroll-content">
          {items.map((item) => (
            <div
              className={
                item.role === "user"
                  ? "chat-bubble-user"
                  : item.role === "divider"
                    ? "chat-bubble-divider"
                    : "chat-bubble"
              }
              data-role={item.role}
              key={item.key}
            >
              {item.header}
              {item.content}
            </div>
          ))}
        </div>
      </div>
    );
  }

  return {
    default: { List: BubbleList },
    __esModule: true,
  };
});

vi.mock("@ant-design/x/es/sender", () => ({
  default: ({
    value,
    onChange,
    onKeyDown,
    placeholder,
    disabled,
    onSubmit,
    loading,
  }: {
    value: string;
    onChange: (value: string) => void;
    onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
    placeholder?: string;
    disabled?: boolean;
    onSubmit?: (value: string) => void;
    loading?: boolean;
  }) => (
    <div data-loading={loading ? "true" : "false"}>
      <textarea
        aria-label={placeholder || "sender"}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            onSubmit?.(value);
          }
        }}
      />
      <button type="button" disabled={disabled} onClick={() => onSubmit?.(value)}>
        Submit
      </button>
    </div>
  ),
}));

vi.mock("@ant-design/x/es/suggestion", () => ({
  default: ({
    children,
  }: {
    children: (props: {
      onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
      onTrigger: (value: unknown) => void;
    }) => React.ReactNode;
  }) => <>{children({ onKeyDown: () => {}, onTrigger: () => {} })}</>,
}));

vi.mock("antd/es/modal", () => ({
  default: ({
    open,
    title,
    children,
    footer,
  }: {
    open: boolean;
    title?: React.ReactNode;
    children?: React.ReactNode;
    footer?: React.ReactNode;
  }) =>
    open ? (
      <div role="dialog" aria-label={typeof title === "string" ? title : undefined}>
        {title ? <div>{title}</div> : null}
        {children}
        {footer}
      </div>
    ) : null,
}));

vi.mock("antd/es/input", () => ({
  default: ({
    value,
    onChange,
    onKeyDown,
    placeholder,
    disabled,
    autoFocus,
  }: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input
      autoFocus={autoFocus}
      disabled={disabled}
      placeholder={placeholder}
      value={typeof value === "string" ? value : ""}
      onChange={onChange}
      onKeyDown={onKeyDown}
    />
  ),
}));

vi.mock("antd/es/select", () => ({
  default: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; label: string }>;
  }) => (
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock("antd/es/tabs", () => ({
  default: ({
    items,
  }: {
    items: Array<{ key: string; label?: React.ReactNode; children: React.ReactNode }>;
  }) => (
    <div data-testid="tabs">
      {items.map((item) => (
        <section data-tab-key={item.key} key={item.key}>
          {item.label ? <div>{item.label}</div> : null}
          {item.children}
        </section>
      ))}
    </div>
  ),
}));

vi.mock("../components/PiSessionSection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/PiSessionSection")>();

  return {
    ...actual,
    PiSessionSection: ({
      projects,
      onSelectSession,
    }: {
      projects: Array<{
        name: string;
        sessions: Array<{ id: string; name?: string; firstMessage: string }>;
      }>;
      onSelectSession: (sessionId: string) => void;
    }) => (
      <div data-testid="pi-session-section">
        {projects.map((project) => (
          <div data-project-name={project.name} key={project.name}>
            {project.sessions.map((session) => (
              <button
                data-testid="pi-session-row"
                key={session.id}
                type="button"
                onClick={() => onSelectSession(session.id)}
              >
                {session.name || session.firstMessage}
              </button>
            ))}
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            const firstSessionId = projects[0]?.sessions[0]?.id;
            if (firstSessionId) {
              onSelectSession(firstSessionId);
            }
          }}
        >
          Open first session
        </button>
      </div>
    ),
  };
});

vi.mock("../MarkdownContent", () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>,
}));

vi.mock("../components/Minimap", () => ({
  default: () => <div data-testid="minimap" />,
}));

vi.mock("../components/TerminalPanel", () => ({
  TerminalPanel: ({ initialCommand }: { initialCommand?: string }) => (
    <div
      className="terminal-panel"
      data-initial-command={initialCommand || ""}
      data-testid="terminal-panel"
      tabIndex={0}
    />
  ),
}));

import App from "../App";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function createJsonResponse(body: unknown, ok = true) {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 500,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function createStreamResponse(events: Array<Record<string, unknown>>) {
  const encoder = new TextEncoder();
  const payload = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });

  return new Response(stream, { status: 200 });
}

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
  });
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  descriptor?.set?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function clearTestStorage() {
  const storage = window.localStorage as Storage | Record<string, unknown> | undefined;
  if (!storage) return;

  if (typeof (storage as Storage).clear === "function") {
    (storage as Storage).clear();
    return;
  }

  for (const key of Object.keys(storage)) {
    if (typeof (storage as Storage).removeItem === "function") {
      (storage as Storage).removeItem(key);
    } else {
      delete (storage as Record<string, unknown>)[key];
    }
  }
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();

  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function seedSelectedPiSession() {
  mockState.projects = [
    {
      name: "workspace",
      path: "/tmp/workspace",
      sessions: [
        {
          id: "session-1",
          name: "Session 1",
          firstMessage: "First message",
          messageCount: 1,
          created: "2026-01-01T00:00:00.000Z",
          modified: "2026-01-01T00:00:00.000Z",
          status: "in_progress",
        },
      ],
    },
  ];
  mockState.sessionDetail = {
    session: {
      id: "session-1",
      name: "Session 1",
      cwd: "/tmp/workspace",
      projectName: "workspace",
      created: "2026-01-01T00:00:00.000Z",
      modified: "2026-01-01T00:00:00.000Z",
      status: "in_progress",
    },
    messages: [],
  };
  localStorage.setItem("my-pi-active-session-id", "session-1");
  localStorage.setItem("my-pi-active-pi-project-path", "/tmp/workspace");
}

function dispatchSidebarShortcut(
  target: EventTarget = document,
  overrides?: { ctrlKey?: boolean; metaKey?: boolean },
) {
  const event = new KeyboardEvent("keydown", {
    key: "b",
    bubbles: true,
    cancelable: true,
    ctrlKey: overrides?.ctrlKey ?? false,
    metaKey: overrides?.metaKey ?? true,
  });
  target.dispatchEvent(event);
  return event;
}

function toUrlString(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

describe("App sidebar shortcut", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mockState.projects = [];
    mockState.sessionDetail = null;
    mockState.pendingChatPromise = null;
    const memoryStorage = createMemoryStorage();
    vi.stubGlobal("localStorage", memoryStorage);
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: memoryStorage,
    });
    clearTestStorage();
    window.history.pushState({}, "", "/");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = toUrlString(input);

        if (url.endsWith("/api/skills")) {
          return createJsonResponse({ skills: [] });
        }
        if (url.endsWith("/api/models")) {
          return createJsonResponse({ models: [] });
        }
        if (url.endsWith("/api/cwd")) {
          return createJsonResponse({ cwd: "/tmp/workspace" });
        }
        if (url.endsWith("/api/versions")) {
          return createJsonResponse({
            actionToken: "test-action-token",
            pi: {
              currentVersion: "0.80.3",
              latestVersion: "0.80.6",
              updateAvailable: true,
            },
            piWorkspace: {
              currentVersion: "0.1.0",
              latestVersion: "0.2.0",
              updateAvailable: true,
            },
          });
        }
        if (url.endsWith("/api/versions/pi-workspace/upgrade")) {
          return createJsonResponse({
            target: "pi-workspace",
            ok: true,
            currentVersion: null,
            restartRequired: true,
            message: "pi-workspace was upgraded. Restart it to use the new version.",
          });
        }
        if (url.endsWith("/api/pi-plugins/update")) {
          return createJsonResponse({
            ok: true,
            message: "Pi packages updated.",
            output: "Updated npm:@acme/pi-preview",
          });
        }
        if (url.endsWith("/api/pi-plugins") || url.endsWith("/api/pi-plugins/reload")) {
          return createJsonResponse({
            actionToken: "test-plugin-token",
            plugins: [
              {
                source: "npm:@acme/pi-preview",
                scope: "project",
                sourceType: "npm",
                status: "installed",
                filtered: false,
                resources: { extensions: 1, skills: 0, prompts: 0, themes: 0 },
                diagnostics: [],
              },
            ],
            commands: [],
            diagnostics: [],
          });
        }
        if (url.endsWith("/api/pi-sessions")) {
          return createJsonResponse({ projects: mockState.projects });
        }
        if (url.endsWith("/commands")) {
          return createJsonResponse({
            commands: [
              {
                name: "skill:deploy-checklist",
                description: "Run the deployment checklist",
                source: "skill",
                scope: "project",
                origin: "package",
                path: "/tmp/workspace/skills/deploy/SKILL.md",
                packageSource: "npm:@acme/pi-preview",
              },
            ],
          });
        }
        if (url.includes("/api/pi-sessions/")) {
          return createJsonResponse(mockState.sessionDetail);
        }
        if (url.endsWith("/api/chat/steer")) {
          return createJsonResponse({ ok: true });
        }
        if (url.endsWith("/api/chat")) {
          if (mockState.pendingChatPromise) {
            return mockState.pendingChatPromise;
          }
          return createJsonResponse({});
        }

        throw new Error(`Unhandled fetch: ${url}`);
      }),
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root.unmount();
      });
    }
    container?.remove();
    vi.unstubAllGlobals();
  });

  it("toggles the left sidebar from a standard app context with Cmd+B", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const shell = container.querySelector(".app-shell");
    expect(shell?.className).not.toContain("app-shell-collapsed");

    await act(async () => {
      dispatchSidebarShortcut();
    });

    expect(shell?.className).toContain("app-shell-collapsed");
  });

  it("toggles the left sidebar while the Session composer is focused", async () => {
    seedSelectedPiSession();

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const shell = container.querySelector(".app-shell");
    const composer = container.querySelector("textarea");
    expect(composer).toBeInstanceOf(HTMLTextAreaElement);

    composer?.focus();
    expect(document.activeElement).toBe(composer);

    await act(async () => {
      dispatchSidebarShortcut(composer!);
    });

    expect(shell?.className).toContain("app-shell-collapsed");
    expect(document.activeElement).toBe(composer);
  });

  it("toggles the left sidebar even when a nested composer listener stops bubbling", async () => {
    seedSelectedPiSession();

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const shell = container.querySelector(".app-shell");
    const composer = container.querySelector("textarea");
    expect(composer).toBeInstanceOf(HTMLTextAreaElement);

    const stopShortcutBubble = (event: Event) => {
      event.stopPropagation();
    };

    composer?.parentElement?.addEventListener("keydown", stopShortcutBubble);

    try {
      composer?.focus();
      expect(document.activeElement).toBe(composer);

      await act(async () => {
        dispatchSidebarShortcut(composer!);
      });

      expect(shell?.className).toContain("app-shell-collapsed");
    } finally {
      composer?.parentElement?.removeEventListener("keydown", stopShortcutBubble);
    }
  });

  it("does not toggle the left sidebar while the hotkeys modal dialog is open", async () => {
    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const shell = container.querySelector(".app-shell");
    const hotkeysButton = container.querySelector('button[title="Keyboard shortcuts"]');
    expect(hotkeysButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      hotkeysButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      dispatchSidebarShortcut();
    });

    expect(shell?.className).not.toContain("app-shell-collapsed");
  });

  it("does not toggle the left sidebar while the Terminal panel is focused", async () => {
    seedSelectedPiSession();
    localStorage.setItem("my-pi-panel-mode", "terminal");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const shell = container.querySelector(".app-shell");
    const terminalPanel = container.querySelector('[data-testid="terminal-panel"]');
    expect(terminalPanel).toBeInstanceOf(HTMLDivElement);

    (terminalPanel as HTMLDivElement).focus();
    expect(document.activeElement).toBe(terminalPanel);

    await act(async () => {
      dispatchSidebarShortcut(terminalPanel!);
    });

    expect(shell?.className).not.toContain("app-shell-collapsed");
  });

  it("queues a following-up message and clears the composer during streaming", async () => {
    seedSelectedPiSession();
    mockState.pendingChatPromise = new Promise(() => {
      // Keep the request pending while exercising the session controls.
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const composer = container.querySelector("textarea");
    const submitButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Submit",
    );

    expect(composer).toBeInstanceOf(HTMLTextAreaElement);
    expect(submitButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "First prompt");
    });

    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect((composer as HTMLTextAreaElement).disabled).toBe(false);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "Second prompt");
    });

    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect((composer as HTMLTextAreaElement).value).toBe("");
    expect(container.textContent).toContain("Following up");
    expect(container.textContent).toContain("Second prompt");
  });

  it("sends steering immediately from Cmd+Enter and renders it inside the transcript", async () => {
    seedSelectedPiSession();
    mockState.pendingChatPromise = new Promise(() => {
      // Keep the request pending while exercising the session controls.
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const composer = container.querySelector("textarea");
    const submitButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Submit",
    );

    expect(composer).toBeInstanceOf(HTMLTextAreaElement);
    expect(submitButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "First prompt");
    });

    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "Steer now");
    });

    await act(async () => {
      composer?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect((composer as HTMLTextAreaElement).value).toBe("");
    expect(container.textContent).toContain("Steering");
    expect(container.textContent).toContain("Steer now");
    expect(container.textContent).not.toContain("Active Steering");
    expect(
      vi.mocked(fetch).mock.calls.some(([input]) => toUrlString(input).endsWith("/api/chat/steer")),
    ).toBe(true);
  });

  it("removes any queued following-up message from the sender queue", async () => {
    seedSelectedPiSession();
    mockState.pendingChatPromise = new Promise(() => {
      // Keep the request pending while exercising the session controls.
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const composer = container.querySelector("textarea");
    const submitButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Submit",
    );

    expect(composer).toBeInstanceOf(HTMLTextAreaElement);
    expect(submitButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "First prompt");
    });
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "Second prompt");
    });
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "Third prompt");
    });
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Second prompt");
    expect(container.textContent).toContain("Third prompt");

    const removeThirdButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.getAttribute("aria-label") === "Remove queued follow-up: Third prompt",
    );
    expect(removeThirdButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      removeThirdButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Second prompt");
    expect(container.textContent).not.toContain("Third prompt");
  });

  it("delivers queued following-up messages as normal user bubbles after streaming finishes", async () => {
    seedSelectedPiSession();

    let chatCallCount = 0;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = toUrlString(input);

      if (url.endsWith("/api/skills")) {
        return createJsonResponse({ skills: [] });
      }
      if (url.endsWith("/api/models")) {
        return createJsonResponse({ models: [] });
      }
      if (url.endsWith("/api/cwd")) {
        return createJsonResponse({ cwd: "/tmp/workspace" });
      }
      if (url.endsWith("/api/pi-sessions")) {
        return createJsonResponse({ projects: mockState.projects });
      }
      if (url.includes("/api/pi-sessions/")) {
        return createJsonResponse(mockState.sessionDetail);
      }
      if (url.endsWith("/api/chat/steer")) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith("/api/chat")) {
        chatCallCount += 1;

        if (chatCallCount === 1) {
          mockState.sessionDetail = {
            session: mockState.sessionDetail!.session,
            messages: [
              {
                id: "first-user",
                role: "user",
                content: "First prompt",
                timestamp: Date.now(),
              },
              {
                id: "first-assistant",
                role: "assistant",
                content: "First answer",
                provider: "openai",
                model: "gpt-4o-mini",
                timestamp: Date.now() + 1,
              },
            ],
          };

          return createStreamResponse([
            {
              type: "done",
              message: {
                role: "assistant",
                content: "First answer",
                provider: "openai",
                model: "gpt-4o-mini",
                timestamp: Date.now() + 1,
              },
            },
          ]);
        }

        mockState.sessionDetail = {
          session: mockState.sessionDetail!.session,
          messages: [
            {
              id: "first-user",
              role: "user",
              content: "First prompt",
              timestamp: Date.now(),
            },
            {
              id: "first-assistant",
              role: "assistant",
              content: "First answer",
              provider: "openai",
              model: "gpt-4o-mini",
              timestamp: Date.now() + 1,
            },
            {
              id: "second-user",
              role: "user",
              content: "Second prompt",
              timestamp: Date.now() + 2,
            },
            {
              id: "second-assistant",
              role: "assistant",
              content: "Second answer",
              provider: "openai",
              model: "gpt-4o-mini",
              timestamp: Date.now() + 3,
            },
          ],
        };

        return createStreamResponse([
          {
            type: "done",
            message: {
              role: "assistant",
              content: "Second answer",
              provider: "openai",
              model: "gpt-4o-mini",
              timestamp: Date.now() + 3,
            },
          },
        ]);
      }

      throw new Error(`Unhandled fetch: ${url}`);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const composer = container.querySelector("textarea");
    const submitButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Submit",
    );

    expect(composer).toBeInstanceOf(HTMLTextAreaElement);
    expect(submitButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "First prompt");
    });
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "Second prompt");
    });
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await flushEffects();
    await flushEffects();

    expect(chatCallCount).toBe(2);
    expect(container.textContent).toContain("First prompt");
    expect(container.textContent).toContain("Second prompt");
    expect(container.textContent).toContain("Second answer");
    expect(container.textContent).not.toContain("Following up");
  });

  it("hydrates the selected session and terminal mode from the URL before localStorage", async () => {
    mockState.projects = [
      {
        name: "workspace",
        path: "/tmp/workspace",
        sessions: [
          {
            id: "session-1",
            name: "Session 1",
            firstMessage: "First message",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];
    mockState.sessionDetail = {
      session: {
        id: "session-1",
        name: "Session 1",
        cwd: "/tmp/workspace",
        projectName: "workspace",
        created: "2026-01-01T00:00:00.000Z",
        modified: "2026-01-01T00:00:00.000Z",
        status: "in_progress",
      },
      messages: [],
    };

    localStorage.setItem("my-pi-active-session-id", "other-session");
    localStorage.setItem("my-pi-active-pi-project-path", "/tmp/other");
    localStorage.setItem("my-pi-panel-mode", "chat");
    window.history.pushState({}, "", "/sessions/session-1?panel=terminal");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    expect(window.location.pathname).toBe("/sessions/session-1");
    expect(window.location.search).toBe("?panel=terminal");
    expect(container.querySelector('[data-testid="terminal-panel"]')).toBeInstanceOf(
      HTMLDivElement,
    );
  });

  it("pushes the selected Pi session into the URL", async () => {
    mockState.projects = [
      {
        name: "workspace",
        path: "/tmp/workspace",
        sessions: [
          {
            id: "session-1",
            name: "Session 1",
            firstMessage: "First message",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];
    mockState.sessionDetail = {
      session: {
        id: "session-1",
        name: "Session 1",
        cwd: "/tmp/workspace",
        projectName: "workspace",
        created: "2026-01-01T00:00:00.000Z",
        modified: "2026-01-01T00:00:00.000Z",
        status: "in_progress",
      },
      messages: [],
    };

    window.history.pushState({}, "", "/");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const openSessionButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Open first session",
    );
    expect(openSessionButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      openSessionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(window.location.pathname).toBe("/sessions/session-1");
    expect(window.location.search).toBe("?panel=chat");
  });

  it("does not show loading copy while a selected Pi session is still loading", async () => {
    mockState.projects = [
      {
        name: "workspace",
        path: "/tmp/workspace",
        sessions: [
          {
            id: "session-1",
            name: "Session 1",
            firstMessage: "First message",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];

    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = toUrlString(input);

      if (url.endsWith("/api/skills")) {
        return createJsonResponse({ skills: [] });
      }
      if (url.endsWith("/api/models")) {
        return createJsonResponse({ models: [] });
      }
      if (url.endsWith("/api/cwd")) {
        return createJsonResponse({ cwd: "/tmp/workspace" });
      }
      if (url.endsWith("/api/pi-sessions")) {
        return createJsonResponse({ projects: mockState.projects });
      }
      if (url.includes("/api/pi-sessions/")) {
        return new Promise<Response>(() => {});
      }
      if (url.endsWith("/api/chat/steer")) {
        return createJsonResponse({ ok: true });
      }
      if (url.endsWith("/api/chat")) {
        return createJsonResponse({});
      }

      throw new Error(`Unhandled fetch: ${url}`);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const openSessionButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Open first session",
    );
    expect(openSessionButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      openSessionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(container.textContent).not.toContain("Loading Pi session history");
    expect(container.textContent).not.toContain(
      "Fetching the active branch from your local Pi session store.",
    );
  });

  it("renders Pi session thinking and tool history inside a single assistant turn", async () => {
    seedSelectedPiSession();
    mockState.sessionDetail = {
      session: mockState.sessionDetail!.session,
      messages: [
        {
          id: "user-1",
          role: "user",
          content: "Question",
          timestamp: 1,
        },
        {
          id: "thinking-1",
          role: "thinking",
          content: "Plan A",
          timestamp: 2,
        },
        {
          id: "assistant-1",
          role: "assistant",
          content: "First update",
          provider: "openai",
          model: "gpt-4o-mini",
          timestamp: 3,
        },
        {
          id: "tool-1",
          role: "tool",
          toolName: "read_file",
          content: "file output",
          isError: false,
          expandable: true,
          timestamp: 4,
        },
        {
          id: "thinking-2",
          role: "thinking",
          content: " + Plan B",
          timestamp: 5,
        },
        {
          id: "assistant-2",
          role: "assistant",
          content: "Final answer",
          provider: "openai",
          model: "gpt-4o-mini",
          timestamp: 6,
        },
      ],
    };

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const assistantBubbles = container.querySelectorAll(
      ".ant-bubble-list-scroll-content > .chat-bubble",
    );

    expect(assistantBubbles).toHaveLength(1);
    expect(container.textContent).toContain("Final answer");
    expect(container.textContent).toContain("Earlier updates");
    expect(container.textContent).toContain("Thinking trace");
    expect(container.textContent).toContain("Tool activity");
    expect(container.textContent).toContain("First update");
    expect(container.textContent).toContain("Plan A + Plan B");
    expect(container.textContent).toContain("file output");
  });

  it("updates the URL when the panel mode changes", async () => {
    seedSelectedPiSession();
    window.history.pushState({}, "", "/sessions/session-1?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const settingsButton = container.querySelector('button[title="Settings"]');
    expect(settingsButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      settingsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    const selects = Array.from(container.querySelectorAll("select"));
    const panelModeSelect = selects[1];
    expect(panelModeSelect).toBeInstanceOf(HTMLSelectElement);

    await act(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
      descriptor?.set?.call(panelModeSelect, "terminal");
      panelModeSelect?.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const confirmButton = container.querySelector('[data-testid="settings-save-button"]');
    expect(confirmButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?panel=terminal");
  });

  it("opens the settings page route instead of a modal dialog", async () => {
    window.history.pushState({}, "", "/?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const settingsButton = container.querySelector('button[title="Settings"]');
    expect(settingsButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      settingsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(window.location.pathname).toBe("/settings");
    expect(window.location.search).toBe("?panel=chat");
    expect(container.querySelector('[data-testid="settings-page"]')).toBeInstanceOf(HTMLElement);
    expect(container.querySelector(".sidebar")).toBeNull();
    expect(container.querySelector(".app-shell")).toBeNull();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows Pi and pi-workspace versions in the settings version tab", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    expect(container.textContent).toContain("Version");
    expect(container.textContent).toContain("Pi CLI");
    expect(container.textContent).toContain("0.80.3");
    expect(container.textContent).toContain("0.80.6");
    expect(container.textContent).toContain("pi-workspace");
    expect(container.textContent).toContain("0.1.0");
    expect(container.textContent).toContain("0.2.0");

    const upgradePiButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Upgrade Pi",
    );
    const upgradeWorkspaceButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Upgrade pi-workspace",
    );
    expect(upgradePiButton).toBeInstanceOf(HTMLButtonElement);
    expect(upgradePiButton?.disabled).toBe(false);
    expect(upgradeWorkspaceButton).toBeInstanceOf(HTMLButtonElement);
    expect(upgradeWorkspaceButton?.disabled).toBe(false);
  });

  it("shows configured Pi plugins and only exposes refresh in Settings", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    expect(container.querySelector('[data-testid="plugins-settings"]')).not.toBeNull();
    const pluginsSection = container.querySelector('[data-testid="plugins-settings"]');
    expect(pluginsSection?.textContent).toContain("npm:@acme/pi-preview");
    expect(pluginsSection?.textContent).toContain("project");
  });

  it("updates installed Pi packages from the plugins tab", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const updateButton = container.querySelector('[data-testid="pi-plugins-update-button"]');
    expect(updateButton).toBeInstanceOf(HTMLButtonElement);
    expect(updateButton?.textContent).toBe("Update packages");

    await act(async () => {
      updateButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();
    await flushEffects();

    const pluginsSection = container.querySelector('[data-testid="plugins-settings"]');
    expect(pluginsSection?.textContent).toContain("Packages updated.");
  });

  it("opens the interactive sudo terminal when package update needs authorization", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (toUrlString(input).endsWith("/api/pi-plugins/update")) {
        return createJsonResponse(
          {
            error: "Administrator permission is required.",
            requiresInteractiveSudo: true,
            interactiveCommand: "sudo '/global/bin/pi' 'update' '--extensions'",
          },
          false,
        );
      }
      if (!defaultFetch) throw new Error("Missing default fetch implementation");
      return defaultFetch(input, init);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const updateButton = container.querySelector('[data-testid="pi-plugins-update-button"]');
    expect(updateButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      updateButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();
    await flushEffects();

    expect(container.textContent).toContain("Administrator authorization");
    expect(
      container
        .querySelector('[data-testid="terminal-panel"]')
        ?.getAttribute("data-initial-command"),
    ).toBe("sudo '/global/bin/pi' 'update' '--extensions'");
  });

  it("loads plugin slash commands for the active Pi session", async () => {
    seedSelectedPiSession();

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const composer = container.querySelector("textarea");
    expect(composer).toBeInstanceOf(HTMLTextAreaElement);

    await act(async () => {
      setTextareaValue(composer as HTMLTextAreaElement, "/skill:dep");
      composer?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });

    expect((composer as HTMLTextAreaElement).value).toBe("/skill:deploy-checklist ");
  });

  it("confirms a pi-workspace upgrade and shows the restart result", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const upgradeWorkspaceButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Upgrade pi-workspace",
    );
    await act(async () => {
      upgradeWorkspaceButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).toBeInstanceOf(HTMLElement);
    expect(dialog?.textContent).toContain("Upgrade pi-workspace?");

    const confirmButton = Array.from(dialog?.querySelectorAll("button") || []).find(
      (button) => button.textContent === "Upgrade",
    );
    await act(async () => {
      confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();
    await flushEffects();

    expect(container.textContent).toContain("Restart pi-workspace to use the new version.");
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(
          ([input, init]) =>
            toUrlString(input).endsWith("/api/versions/pi-workspace/upgrade") &&
            init?.method === "POST" &&
            new Headers(init.headers).get("x-pi-workspace-action-token") === "test-action-token",
        ),
    ).toBe(true);
  });

  it("opens an interactive terminal when sudo needs password or Touch ID authorization", async () => {
    window.history.pushState({}, "", "/settings?panel=chat");
    const defaultFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (toUrlString(input).endsWith("/api/versions/pi/upgrade")) {
        return createJsonResponse(
          {
            error: "Administrator permission is required.",
            requiresInteractiveSudo: true,
            interactiveCommand: "sudo '/global/bin/pi' 'update'",
          },
          false,
        );
      }
      if (!defaultFetch) throw new Error("Missing default fetch implementation");
      return defaultFetch(input, init);
    });

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const upgradePiButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Upgrade Pi",
    );
    await act(async () => {
      upgradePiButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const confirmation = container.querySelector('[role="dialog"]');
    const confirmButton = Array.from(confirmation?.querySelectorAll("button") || []).find(
      (button) => button.textContent === "Upgrade",
    );
    await act(async () => {
      confirmButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();
    await flushEffects();

    expect(container.textContent).toContain("Administrator authorization");
    expect(
      container
        .querySelector('[data-testid="terminal-panel"]')
        ?.getAttribute("data-initial-command"),
    ).toBe("sudo '/global/bin/pi' 'update'");
  });

  it("returns to the home route when the settings back button is clicked", async () => {
    window.history.pushState({}, "", "/settings?panel=terminal");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    const backButton = container.querySelector('[data-testid="settings-back-button"]');
    expect(backButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      backButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("?panel=terminal");
  });

  it("shows archived chats in the third settings tab and restores them back to the home sidebar", async () => {
    mockState.projects = [
      {
        name: "workspace",
        path: "/tmp/workspace",
        sessions: [
          {
            id: "session-1",
            name: "Visible Session",
            firstMessage: "Visible message",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
          {
            id: "session-2",
            name: "Archived Session Title",
            firstMessage: "Archived message",
            messageCount: 1,
            created: "2026-01-02T00:00:00.000Z",
            modified: "2026-01-02T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];
    localStorage.setItem("my-pi-archived-pi-sessions", JSON.stringify(["session-2"]));
    window.history.pushState({}, "", "/?panel=chat");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();

    expect(container.textContent).toContain("Visible Session");
    expect(container.textContent).not.toContain("Archived Session Title");

    const settingsButton = container.querySelector('button[title="Settings"]');
    expect(settingsButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      settingsButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(container.textContent).toContain("Archived Chat");
    expect(container.textContent).toContain("Archived Session Title");

    const restoreButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Restore",
    );
    expect(restoreButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      restoreButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(container.textContent).not.toContain("Archived Session Title");

    const backButton = container.querySelector('[data-testid="settings-back-button"]');
    expect(backButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      backButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(container.textContent).toContain("Archived Session Title");
  });

  it("opens a new tab when selecting a session in terminal mode", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    mockState.projects = [
      {
        name: "workspace",
        path: "/tmp/workspace",
        sessions: [
          {
            id: "session-1",
            name: "Session 1",
            firstMessage: "First message",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];
    localStorage.setItem("my-pi-panel-mode", "terminal");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const openSessionButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Open first session",
    );
    expect(openSessionButton).toBeInstanceOf(HTMLButtonElement);
    expect(openSpy).not.toHaveBeenCalled();

    await act(async () => {
      openSessionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith("/sessions/session-1?panel=terminal", "_blank");

    openSpy.mockRestore();
  });

  it("does not open a new tab when selecting a session in chat mode", async () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    mockState.projects = [
      {
        name: "workspace-2",
        path: "/tmp/workspace-2",
        sessions: [
          {
            id: "session-2",
            name: "Session 2",
            firstMessage: "Another session",
            messageCount: 1,
            created: "2026-01-01T00:00:00.000Z",
            modified: "2026-01-01T00:00:00.000Z",
            status: "in_progress",
          },
        ],
      },
    ];
    mockState.sessionDetail = {
      session: {
        id: "session-2",
        name: "Session 2",
        cwd: "/tmp/workspace-2",
        projectName: "workspace-2",
        created: "2026-01-01T00:00:00.000Z",
        modified: "2026-01-01T00:00:00.000Z",
        status: "in_progress",
      },
      messages: [],
    };
    window.history.pushState({}, "", "/");

    await act(async () => {
      root.render(<App />);
    });
    await flushEffects();
    await flushEffects();

    const openSessionButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Open first session",
    );
    expect(openSessionButton).toBeInstanceOf(HTMLButtonElement);

    await act(async () => {
      openSessionButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await flushEffects();

    expect(openSpy).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/sessions/session-2");
    expect(window.location.search).toBe("?panel=chat");

    openSpy.mockRestore();
  });
});
