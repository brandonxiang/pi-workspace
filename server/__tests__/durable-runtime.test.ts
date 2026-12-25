import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";

const authMock = vi.hoisted(() => ({
  current: null as null | {
    modelRuntime: unknown;
    modelRegistry: {
      find: (provider: string, modelId: string) => unknown;
      hasConfiguredAuth: () => boolean;
    };
  },
}));

vi.mock("../utils/auth.js", () => ({
  createLocalModelRegistry: async () => authMock.current,
  getMissingAuthMessage: (provider: string) => `Missing local ${provider} auth.`,
}));

import { createHttpServer } from "../http/server.js";
import type { HttpServer } from "../http/types.js";
import { registerChatRoutes } from "../router/chat.js";
import { registerLocalActionRoutes } from "../router/local-actions.js";
import { registerPiSessionRoutes } from "../router/pi-sessions.js";
import { registerSessionNameRoutes } from "../router/session-name.js";
import { closeDurableRuntime, getDurableSessionHandle } from "../utils/durable-runtime.js";

describe("durable pi runtime routes", () => {
  const servers: HttpServer[] = [];
  let dbDir: string;
  let previousFlag: string | undefined;
  let previousDb: string | undefined;

  beforeEach(() => {
    dbDir = mkdtempSync(path.join(tmpdir(), "pi-workspace-durable-"));
    previousFlag = process.env.PI_WORKSPACE_DURABLE;
    previousDb = process.env.PI_WORKSPACE_DURABLE_DB;
    process.env.PI_WORKSPACE_DURABLE = "1";
    process.env.PI_WORKSPACE_DURABLE_DB = path.join(dbDir, "workspace.sqlite");
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.close()));
    servers.splice(0);
    await closeDurableRuntime();
    if (previousFlag === undefined) delete process.env.PI_WORKSPACE_DURABLE;
    else process.env.PI_WORKSPACE_DURABLE = previousFlag;
    if (previousDb === undefined) delete process.env.PI_WORKSPACE_DURABLE_DB;
    else process.env.PI_WORKSPACE_DURABLE_DB = previousDb;
    rmSync(dbDir, { recursive: true, force: true });
    authMock.current = null;
    vi.restoreAllMocks();
  });

  function setupFauxProvider() {
    const faux = fauxProvider({
      provider: "faux",
      tokensPerSecond: 80,
      models: [{ id: "alpha", contextWindow: 100_000, maxTokens: 10_000 }],
    });
    const modelRuntime = createModels();
    modelRuntime.setProvider(faux.provider);
    const model = faux.getModel("alpha");
    if (!model) throw new Error("Faux model was not registered");
    authMock.current = {
      modelRuntime,
      modelRegistry: {
        find: (provider, modelId) =>
          provider === model.provider && modelId === model.id ? model : undefined,
        hasConfiguredAuth: () => true,
      },
    };
    return { faux, model };
  }

  function createServer() {
    const server = createHttpServer();
    servers.push(server);
    registerPiSessionRoutes(server);
    registerChatRoutes(server);
    registerSessionNameRoutes(server);
    registerLocalActionRoutes(server);
    return server;
  }

  async function createDurableSession(server: HttpServer, cwd: string): Promise<string> {
    const response = await server.inject({
      method: "POST",
      url: "/api/pi-sessions",
      body: { cwd },
    });
    expect(response.statusCode).toBe(200);
    const projects = response.json().projects as Array<{
      path?: string;
      sessions: Array<{ id: string }>;
    }>;
    const project = projects.find((item) => item.path === cwd);
    const session = project?.sessions[0];
    expect(session?.id).toBeTruthy();
    return session!.id;
  }

  it("creates a durable session and streams an answer through /api/chat", async () => {
    const { faux, model } = setupFauxProvider();
    faux.setResponses([
      fauxAssistantMessage(
        "Hello from durable streaming answer. This response should arrive as incremental deltas in the browser.",
      ),
    ]);
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);

    const chatResponse = await server.inject({
      method: "POST",
      url: "/api/chat",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "Hello durable?" },
    });

    expect(chatResponse.statusCode).toBe(200);
    expect(chatResponse.body).toContain('"type":"delta"');
    expect(chatResponse.body).toContain('"type":"done"');
    expect(chatResponse.body).toContain("Hello from durable streaming answer");

    const detailResponse = await server.inject({
      method: "GET",
      url: `/api/pi-sessions/${sessionId}`,
    });
    expect(detailResponse.statusCode).toBe(200);
    const detail = detailResponse.json();
    expect(detail.session.runtime).toBe("durable");
    expect(detail.session.cwd).toBe(dbDir);
    expect(
      detail.messages.some(
        (message: { role: string; content: string }) =>
          message.role === "user" && message.content === "Hello durable?",
      ),
    ).toBe(true);
    expect(
      detail.messages.some(
        (message: { role: string; content: string }) =>
          message.role === "assistant" &&
          message.content ===
            "Hello from durable streaming answer. This response should arrive as incremental deltas in the browser.",
      ),
    ).toBe(true);
  });

  it("restores a durable session after runtime close/reopen", async () => {
    const { faux, model } = setupFauxProvider();
    faux.setResponses([fauxAssistantMessage("Persisted answer")]);
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);
    await server.inject({
      method: "POST",
      url: "/api/chat",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "Persist me" },
    });

    await closeDurableRuntime();

    const detailResponse = await server.inject({
      method: "GET",
      url: `/api/pi-sessions/${sessionId}`,
    });
    expect(detailResponse.statusCode).toBe(200);
    const detail = detailResponse.json();
    expect(
      detail.messages.some(
        (message: { role: string; content: string }) =>
          message.role === "assistant" && message.content === "Persisted answer",
      ),
    ).toBe(true);
  });

  it("queues follow-ups and steers while busy and streams the trailing answer on the watch route", async () => {
    const { faux, model } = setupFauxProvider();
    faux.setResponses([
      fauxAssistantMessage(
        "This is a deliberately long first answer that keeps the durable conversation busy while the user queues additional messages from the UI.",
      ),
      fauxAssistantMessage("Second answer after the follow-up"),
      fauxAssistantMessage("Third answer after the steer"),
    ]);
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);

    const chatPromise = server.inject({
      method: "POST",
      url: "/api/chat",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "First prompt" },
    });

    let active = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const handle = await getDurableSessionHandle(sessionId);
      if (handle) {
        const watch = await handle.conversation.watch(handle.runtime.context);
        const live = (watch.value.docs as Record<string, unknown>)["pi.live"] as
          | { run?: unknown }
          | undefined;
        active = Boolean(live?.run);
        await watch.stop();
        if (active) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(active).toBe(true);

    const followUpResponse = await server.inject({
      method: "POST",
      url: "/api/chat/follow-up",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "Queued follow-up" },
    });
    expect(followUpResponse.statusCode).toBe(200);
    expect(followUpResponse.json()).toMatchObject({ ok: true });
    expect(["queued", "placed"]).toContain(followUpResponse.json().status);

    const steerResponse = await server.inject({
      method: "POST",
      url: "/api/chat/steer",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "Steer now" },
    });
    expect(steerResponse.statusCode).toBe(200);
    expect(steerResponse.json()).toMatchObject({ ok: true });

    const watchPromise = server.inject({
      method: "GET",
      url: `/api/pi-sessions/${sessionId}/stream`,
      headers: { Accept: "text/event-stream" },
    });

    const [chatResponse, watchResponse] = await Promise.all([chatPromise, watchPromise]);
    expect(chatResponse.statusCode).toBe(200);
    expect(chatResponse.body).toContain('"type":"done"');
    expect(watchResponse.statusCode).toBe(200);
    expect(watchResponse.body).toContain('"type":"done"');

    const detailResponse = await server.inject({
      method: "GET",
      url: `/api/pi-sessions/${sessionId}`,
    });
    const detail = detailResponse.json();
    const userContents = detail.messages
      .filter((message: { role: string }) => message.role === "user" || message.role === "steering")
      .map((message: { content: string }) => message.content);
    expect(userContents).toContain("Queued follow-up");
    expect(userContents).toContain("Steer now");
    const assistantContents = detail.messages
      .filter((message: { role: string }) => message.role === "assistant")
      .map((message: { content: string }) => message.content);
    expect(assistantContents).toContain("Second answer after the follow-up");
  });

  it("returns 204 from the watch route when a durable session is idle", async () => {
    setupFauxProvider();
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);

    const response = await server.inject({
      method: "GET",
      url: `/api/pi-sessions/${sessionId}/stream`,
    });
    expect(response.statusCode).toBe(204);
  });

  it("renames and runs local actions for durable sessions", async () => {
    setupFauxProvider();
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);

    const renameResponse = await server.inject({
      method: "PUT",
      url: `/api/sessions/${sessionId}/name`,
      body: { name: "Durable renamed" },
    });
    expect(renameResponse.statusCode).toBe(200);

    const nameAction = await server.inject({
      method: "POST",
      url: "/api/pi-local-actions",
      headers: { "x-pi-session-id": sessionId },
      body: { action: "name", args: "" },
    });
    expect(nameAction.statusCode).toBe(200);
    expect(nameAction.json().result.content).toContain("Durable renamed");

    const statsAction = await server.inject({
      method: "POST",
      url: "/api/pi-local-actions",
      headers: { "x-pi-session-id": sessionId },
      body: { action: "session", args: "" },
    });
    expect(statsAction.statusCode).toBe(200);
    expect(statsAction.json().result.content).toContain(dbDir);

    const exportResponse = await server.inject({
      method: "POST",
      url: "/api/pi-local-actions",
      headers: { "x-pi-session-id": sessionId },
      body: { action: "export", args: "jsonl" },
    });
    expect(exportResponse.statusCode).toBe(200);
    expect(exportResponse.json().result.content).toContain(".jsonl");
    rmSync(exportResponse.json().result.content.match(/`([^`]+\.jsonl)`/)[1], { force: true });

    const detail = await server.inject({ method: "GET", url: `/api/pi-sessions/${sessionId}` });
    expect(detail.json().session.name).toBe("Durable renamed");
  });

  it("compacts a durable session through the local action route", async () => {
    const { faux, model } = setupFauxProvider();
    faux.setResponses([
      fauxAssistantMessage("Initial answer to keep."),
      fauxAssistantMessage("Compacted durable summary."),
    ]);
    const server = createServer();
    const sessionId = await createDurableSession(server, dbDir);
    await server.inject({
      method: "POST",
      url: "/api/chat",
      headers: { "x-pi-session-id": sessionId },
      body: { provider: model.provider, model: model.id, prompt: "Answer before compaction" },
    });

    const handle = await getDurableSessionHandle(sessionId);
    expect(handle).not.toBeNull();
    await handle!.conversation.configure(
      { compaction: { reserveTokens: 0, keepRecentTokens: 0 } },
      handle!.runtime.context,
    );

    const compactResponse = await server.inject({
      method: "POST",
      url: "/api/pi-local-actions",
      headers: { "x-pi-session-id": sessionId },
      body: { action: "compact", args: "Keep the essential context" },
    });
    expect(compactResponse.statusCode).toBe(200);
    expect(compactResponse.json().result.status).toBe("success");
    expect(compactResponse.json().result.content).toContain("Compacted durable summary.");

    const detail = await server.inject({ method: "GET", url: `/api/pi-sessions/${sessionId}` });
    expect(
      detail
        .json()
        .messages.some(
          (message: { role: string; contentType?: string; content?: string }) =>
            message.role === "summary" &&
            typeof message.content === "string" &&
            message.content.includes("Compacted durable summary."),
        ),
    ).toBe(true);
  });
});
