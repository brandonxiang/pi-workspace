import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import type { HttpServer } from "../http/types.js";
import {
  SessionManager,
  getAgentDir,
  createAgentSession,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  loadPiSessionProjects,
  loadPiSessionDetailById,
  loadPiSessionContextById,
  invalidatePiSessionCatalogCache,
} from "../utils/pi-sessions.js";
import { createLocalModelRegistry } from "../utils/auth.js";
import { piSessions } from "../utils/session-helpers.js";
import {
  createDurableSession,
  deleteDurableSessionsByCwd,
  getDurableSessionHandle,
  isDurablePiSession,
  isDurableRuntimeEnabled,
  loadDurableSessionContextUsage,
} from "../utils/durable-runtime.js";
import {
  prepareDurableWatch,
  streamDurableWatch,
  writeDurableSseHeaders,
} from "../utils/durable-chat.js";
import { setSessionLifecycleStatusDefault } from "../utils/pi-sessions.js";

export function registerPiSessionRoutes(server: HttpServer) {
  server.post("/api/pi-sessions", async (request, reply) => {
    const { cwd } = request.body as { cwd?: string };
    if (!cwd?.trim()) {
      reply.code(400);
      return { error: "cwd is required" };
    }

    try {
      if (isDurableRuntimeEnabled()) {
        const created = await createDurableSession(cwd.trim());
        if (!created) throw new Error("Durable runtime is not enabled");
      } else {
        const sm = SessionManager.create(cwd.trim());
        // Force-write the session header to disk so listAll() finds it.
        // SessionManager.create() defers writes until an assistant message appears.
        (sm as unknown as { _rewriteFile(): void })._rewriteFile();
      }
      invalidatePiSessionCatalogCache();
      const projects = await loadPiSessionProjects();
      return { projects };
    } catch (error) {
      reply.code(500);
      return {
        error: error instanceof Error ? error.message : "Failed to create Pi session",
      };
    }
  });

  server.get("/api/pi-sessions", async (_request, reply) => {
    try {
      const projects = await loadPiSessionProjects();
      return { projects };
    } catch (error) {
      reply.code(500);
      return {
        error: error instanceof Error ? error.message : "Failed to list Pi sessions",
      };
    }
  });

  server.get("/api/pi-sessions/:sessionId/stream", async (request, reply) => {
    const { sessionId } = request.params as { sessionId?: string };
    if (!sessionId?.trim()) {
      reply.code(400);
      return { error: "sessionId is required" };
    }

    try {
      const handle = await getDurableSessionHandle(sessionId);
      if (!handle) {
        reply.code(404);
        return { error: "Pi session not found" };
      }

      const probe = await prepareDurableWatch(handle);
      if (!probe.active) {
        reply.code(204).send();
        return;
      }

      reply.hijack();
      const raw = reply.raw;
      writeDurableSseHeaders(raw);
      setSessionLifecycleStatusDefault(sessionId, "in_progress");
      try {
        await streamDurableWatch({ handle, raw, watch: probe.watch });
      } finally {
        setSessionLifecycleStatusDefault(sessionId, "pending_review");
        if (!raw.writableEnded) raw.end();
      }
      return;
    } catch (error) {
      if (!reply.hijacked && !reply.sent) {
        reply.code(500);
        return {
          error: error instanceof Error ? error.message : "Failed to stream Pi session",
        };
      }
    }
  });

  server.get("/api/pi-sessions/:sessionId", async (request, reply) => {
    const { sessionId } = request.params as { sessionId?: string };
    if (!sessionId?.trim()) {
      reply.code(400);
      return { error: "sessionId is required" };
    }

    try {
      const detail = await loadPiSessionDetailById(sessionId);
      if (!detail) {
        reply.code(404);
        return { error: "Pi session not found" };
      }

      return detail;
    } catch (error) {
      reply.code(500);
      return {
        error: error instanceof Error ? error.message : "Failed to load Pi session",
      };
    }
  });

  server.delete("/api/pi-sessions/:encodedProjectPath", async (request, reply) => {
    const { encodedProjectPath } = request.params as { encodedProjectPath?: string };
    if (!encodedProjectPath?.trim()) {
      reply.code(400);
      return { error: "projectPath is required" };
    }

    try {
      const projectPath = decodeURIComponent(encodedProjectPath);
      if (!projectPath.trim()) {
        reply.code(400);
        return { error: "Invalid project path" };
      }

      // Compute default session directory for this project
      const resolvedCwd = path.resolve(projectPath);
      const agentDir = getAgentDir();
      const safePath = `--${resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
      const sessionDir = path.join(agentDir, "sessions", safePath);

      if (existsSync(sessionDir)) {
        rmSync(sessionDir, { recursive: true, force: true });
      }

      // Clean up durable sessions recorded for this project
      const deletedDurableIds = await deleteDurableSessionsByCwd(projectPath);
      let durableIds: string[] | null = null;
      if (deletedDurableIds.length > 0) {
        invalidatePiSessionCatalogCache();
        durableIds = deletedDurableIds;
      }

      // Clean up any Pi agent sessions cached in memory for this project
      const projectSessions = (await loadPiSessionProjects()).find((p) => p.path === projectPath);
      if (projectSessions) {
        for (const session of projectSessions.sessions) {
          piSessions.delete(session.id);
        }
      }
      for (const id of durableIds ?? []) {
        piSessions.delete(id);
      }

      invalidatePiSessionCatalogCache();
      return { ok: true };
    } catch (error) {
      reply.code(500);
      return {
        error: error instanceof Error ? error.message : "Failed to delete project",
      };
    }
  });

  server.get("/api/sessions/:sessionId/context-usage", async (request, reply) => {
    const { sessionId } = request.params as { sessionId?: string };
    if (!sessionId?.trim()) {
      reply.code(400);
      return { error: "sessionId is required" };
    }

    try {
      if (await isDurablePiSession(sessionId)) {
        const contextUsage = await loadDurableSessionContextUsage(sessionId);
        return { contextUsage: contextUsage ?? null };
      }

      // Try the cached Pi agent session first (gives real-time usage)
      const cached = piSessions.get(sessionId);
      if (cached) {
        const contextUsage = cached.session.getContextUsage();
        return { contextUsage: contextUsage ?? null };
      }

      // Otherwise load from session file and create a temporary session
      const context = await loadPiSessionContextById(sessionId);
      if (!context) {
        reply.code(404);
        return { error: "Pi session not found" };
      }

      const { modelRuntime, modelRegistry } = await createLocalModelRegistry();
      const model =
        context.model?.provider && context.model?.modelId
          ? modelRegistry.find(context.model.provider, context.model.modelId)
          : undefined;

      const tempSession = await createAgentSession({
        cwd: context.session.cwd,
        modelRuntime,
        model,
        sessionManager: context.sessionManager,
        settingsManager: SettingsManager.inMemory(),
      });

      const contextUsage = tempSession.session.getContextUsage();
      tempSession.session.dispose();

      return { contextUsage: contextUsage ?? null };
    } catch (error) {
      reply.code(500);
      return {
        error: error instanceof Error ? error.message : "Failed to get context usage",
      };
    }
  });
}
