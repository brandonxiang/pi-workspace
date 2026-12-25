import { writeFileSync } from "node:fs";
import type { SubmissionId } from "@earendil-works/pi-durable";
import { tmpdir } from "node:os";
import path from "node:path";
import { countDurableMessages, getDurableEntryText } from "./durable-transcript.js";
import {
  loadDurableSessionDetailById,
  readDurableEntries,
  renameDurableSession,
  type DurableSessionHandle,
} from "./durable-runtime.js";
import { invalidatePiSessionCatalogCache } from "./pi-sessions.js";
import type {
  ServerLocalActionContext,
  SessionCompactionResult,
  SessionStatsSnapshot,
} from "./pi-local-actions.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeFileStem(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function collectDurableStats(
  statsFile: string,
  sessionId: string,
  entries: Awaited<ReturnType<typeof readDurableEntries>>,
): SessionStatsSnapshot {
  let userMessages = 0;
  let assistantMessages = 0;
  let toolCalls = 0;
  let toolResults = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let cost = 0;

  for (const entry of entries) {
    if (entry.kind === "pi.user" || entry.kind === "workspace.steering") userMessages += 1;
    if (entry.kind === "pi.tool-result") toolResults += 1;
    if (entry.kind !== "pi.assistant") continue;
    assistantMessages += 1;
    const message: unknown = entry.model?.[0];
    if (!isRecord(message)) continue;
    if (Array.isArray(message.content)) {
      for (const item of message.content as unknown[]) {
        if (isRecord(item) && item.type === "toolCall") toolCalls += 1;
      }
    }
    if (isRecord(message.usage)) {
      tokens.input += typeof message.usage.input === "number" ? message.usage.input : 0;
      tokens.output += typeof message.usage.output === "number" ? message.usage.output : 0;
      tokens.cacheRead += typeof message.usage.cacheRead === "number" ? message.usage.cacheRead : 0;
      tokens.cacheWrite +=
        typeof message.usage.cacheWrite === "number" ? message.usage.cacheWrite : 0;
      if (isRecord(message.usage.cost) && typeof message.usage.cost.total === "number") {
        cost += message.usage.cost.total;
      }
    }
  }

  return {
    sessionId,
    sessionFile: statsFile,
    totalMessages: countDurableMessages(entries),
    userMessages,
    assistantMessages,
    toolCalls,
    toolResults,
    tokens,
    cost,
  };
}

export function createDurableLocalActionContext(
  handle: DurableSessionHandle,
): ServerLocalActionContext {
  const { conversation, runtime, meta } = handle;

  return {
    compactSession: async (customInstructions): Promise<SessionCompactionResult> => {
      const taskId = await conversation.compact(customInstructions, runtime.context);
      const settled = await runtime.harness.waitForTask(taskId, runtime.context);
      if (settled.state.status !== "terminal") {
        throw new Error("Compaction did not settle.");
      }
      const outcome = settled.state.outcome;
      if (outcome.status === "failed") {
        throw new Error(outcome.error.message || "Compaction failed.");
      }
      const result = outcome.result as { entryId?: unknown; submissionId?: unknown } | undefined;
      let entryId = typeof result?.entryId === "number" ? result.entryId : undefined;
      if (typeof result?.submissionId === "number") {
        const submission = await runtime.harness.submission(
          result.submissionId as SubmissionId,
          runtime.context,
        );
        const settled = await submission?.wait(runtime.context);
        if (settled?.status === "done") {
          const record = settled as unknown as { answer?: unknown; entry?: unknown };
          if (typeof record.entry === "number") entryId = record.entry;
          else if (typeof record.answer === "number") entryId = record.answer;
        }
      }
      let summary = "";
      if (entryId !== undefined) {
        const entries = await readDurableEntries(conversation, runtime.context);
        const entry = entries.find((candidate) => Number(candidate.id) === entryId);
        if (entry) summary = getDurableEntryText(entry);
      }
      return { summary, tokensBefore: Number.NaN };
    },
    exportToHtml: async () => {
      const detail = await loadDurableSessionDetailById(meta.id);
      if (!detail) throw new Error("Session not found");
      const lines = detail.messages.map((message) => {
        const content = "content" in message ? message.content : "";
        const role = message.role;
        const text = typeof content === "string" ? content : "";
        return `<article class="message ${escapeHtml(role)}"><h3>${escapeHtml(role)}</h3><pre>${escapeHtml(text)}</pre></article>`;
      });
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(detail.session.name)}</title></head><body><h1>${escapeHtml(detail.session.name)}</h1>${lines.join("\n")}</body></html>`;
      const filePath = path.join(
        tmpdir(),
        `pi-session-${safeFileStem(meta.id)}-${Date.now()}.html`,
      );
      writeFileSync(filePath, html, "utf-8");
      return filePath;
    },
    exportToJsonl: async () => {
      const entries = await readDurableEntries(conversation, runtime.context);
      const filePath = path.join(
        tmpdir(),
        `pi-session-${safeFileStem(meta.id)}-${Date.now()}.jsonl`,
      );
      writeFileSync(filePath, entries.map((entry) => JSON.stringify(entry)).join("\n"), "utf-8");
      return filePath;
    },
    getSessionName: async () => meta.name?.trim() || "",
    getSessionStats: async () => {
      const entries = await readDurableEntries(conversation, runtime.context);
      return collectDurableStats(runtime.dbPath, meta.id, entries);
    },
    setSessionName: async (name) => {
      await renameDurableSession(meta.id, name);
      invalidatePiSessionCatalogCache();
    },
  };
}
