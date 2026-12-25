import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  Harness,
  createRegistry,
  type Conversation,
  type ConversationId,
  type Cursor,
  type EntryRecord,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { createLocalModelRegistry } from "./auth.js";
import {
  countDurableMessages,
  durableEntriesToHistory,
  getFirstDurableUserMessage,
  getLatestDurableTimestamp,
} from "./durable-transcript.js";
import type { PiSessionDetailResponse } from "./pi-sessions.js";

export interface DurableSessionMeta {
  id: string;
  conversationId: number;
  cwd: string;
  name?: string;
  created: string;
  modified: string;
  provider?: string;
  modelId?: string;
}

interface DurableSessionIndex {
  version: 1;
  sessions: Record<string, DurableSessionMeta>;
}

export interface DurableSessionCatalogItem {
  id: string;
  cwd: string;
  name?: string;
  firstMessage: string;
  messageCount: number;
  created: Date;
  modified: Date;
}

type ModelRuntimeBundle = Awaited<ReturnType<typeof createLocalModelRegistry>>;

export interface DurableRuntime {
  dbPath: string;
  indexPath: string;
  index: DurableSessionIndex;
  harness: Harness;
  modelRuntime: ModelRuntimeBundle["modelRuntime"];
  modelRegistry: ModelRuntimeBundle["modelRegistry"];
  context: Context;
}

export interface DurableSessionHandle {
  runtime: DurableRuntime;
  meta: DurableSessionMeta;
  conversation: Conversation;
}

let runtimePromise: Promise<DurableRuntime> | null = null;

function isTruthyFlag(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true" || value?.toLowerCase() === "yes";
}

export function isDurableRuntimeEnabled(): boolean {
  return isTruthyFlag(process.env.PI_WORKSPACE_DURABLE);
}

export function getDurableDbPath(): string {
  const configured = process.env.PI_WORKSPACE_DURABLE_DB?.trim();
  if (configured) return configured;
  return join(getAgentDir(), "durable", "workspace.sqlite");
}

function getIndexPath(dbPath: string): string {
  return `${dbPath}.sessions.json`;
}

function readIndexFile(indexPath: string): DurableSessionIndex {
  try {
    if (!existsSync(indexPath)) return { version: 1, sessions: {} };
    const parsed = JSON.parse(readFileSync(indexPath, "utf-8")) as Partial<DurableSessionIndex>;
    if (!parsed || typeof parsed !== "object" || !parsed.sessions) {
      return { version: 1, sessions: {} };
    }
    return { version: 1, sessions: parsed.sessions };
  } catch {
    return { version: 1, sessions: {} };
  }
}

function saveIndex(runtime: DurableRuntime): void {
  const dir = dirname(runtime.indexPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tempPath = `${runtime.indexPath}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tempPath, JSON.stringify(runtime.index, null, 2), "utf-8");
  renameSync(tempPath, runtime.indexPath);
}

async function initializeRuntime(): Promise<DurableRuntime> {
  const dbPath = getDurableDbPath();
  const dbDir = dirname(dbPath);
  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true });
  }
  const indexPath = getIndexPath(dbPath);
  const index = readIndexFile(indexPath);

  const { modelRuntime, modelRegistry } = await createLocalModelRegistry();
  const storage = await openNodeSqliteStorage(dbPath);
  const registry = createRegistry();
  const harness = await Harness.open(
    storage,
    {
      models: modelRuntime,
      registry,
      onReport: (report) => {
        console.error("[pi-workspace] pi-durable report:", report.kind, report.error);
      },
    },
    BACKGROUND_CONTEXT,
  );
  // Continue any run a previous process left unfinished.
  harness.resume();

  return {
    dbPath,
    indexPath,
    index,
    harness,
    modelRuntime,
    modelRegistry,
    context: BACKGROUND_CONTEXT,
  };
}

export async function getDurableRuntime(): Promise<DurableRuntime | null> {
  if (!isDurableRuntimeEnabled()) return null;
  if (!runtimePromise) {
    runtimePromise = initializeRuntime().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }
  return runtimePromise;
}

export async function closeDurableRuntime(): Promise<void> {
  const pending = runtimePromise;
  runtimePromise = null;
  if (!pending) return;
  try {
    const runtime = await pending;
    await runtime.harness.close(BACKGROUND_CONTEXT);
  } catch (error) {
    console.error("[pi-workspace] Failed to close pi-durable runtime:", error);
  }
}

export async function readDurableEntries(conversation: Conversation, context: Context) {
  const entries: EntryRecord[] = [];
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries({ order: "ascending" }, 200, cursor, context);
    entries.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return entries;
}

export async function createDurableSession(cwd: string): Promise<DurableSessionMeta | null> {
  const runtime = await getDurableRuntime();
  if (!runtime) return null;

  const conversation = await runtime.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: { cwd },
    },
    runtime.context,
  );
  const now = new Date().toISOString();
  const meta: DurableSessionMeta = {
    id: randomUUID(),
    conversationId: Number(conversation.id),
    cwd,
    created: now,
    modified: now,
  };
  runtime.index.sessions[meta.id] = meta;
  saveIndex(runtime);
  return meta;
}

export async function getDurableSessionMeta(
  sessionId: string,
): Promise<{ runtime: DurableRuntime; meta: DurableSessionMeta } | null> {
  const runtime = await getDurableRuntime();
  if (!runtime) return null;
  const meta = runtime.index.sessions[sessionId];
  if (!meta) return null;
  return { runtime, meta };
}

export async function isDurablePiSession(sessionId: string): Promise<boolean> {
  return Boolean(await getDurableSessionMeta(sessionId));
}

export async function getDurableSessionHandle(
  sessionId: string,
): Promise<DurableSessionHandle | null> {
  const found = await getDurableSessionMeta(sessionId);
  if (!found) return null;
  const conversation = await found.runtime.harness.conversation(
    found.meta.conversationId as ConversationId,
    found.runtime.context,
  );
  if (!conversation) return null;
  return { runtime: found.runtime, meta: found.meta, conversation };
}

export async function loadDurableSessionDetailById(
  sessionId: string,
): Promise<PiSessionDetailResponse | null> {
  const handle = await getDurableSessionHandle(sessionId);
  if (!handle) return null;

  const entries = await readDurableEntries(handle.conversation, handle.runtime.context);
  const messages = durableEntriesToHistory(entries);
  const firstMessage = getFirstDurableUserMessage(entries);
  const latestTimestamp = getLatestDurableTimestamp(entries);
  const modifiedDate =
    latestTimestamp > 0
      ? new Date(Math.max(latestTimestamp, Date.parse(handle.meta.modified) || 0))
      : new Date(handle.meta.modified);
  const createdDate = new Date(handle.meta.created);
  const projectName = handle.meta.cwd
    ? handle.meta.cwd.replace(/\/$/, "").split("/").pop() || "(unknown)"
    : "(unknown)";

  return {
    session: {
      id: handle.meta.id,
      name: handle.meta.name?.trim() || firstMessage.trim() || "Pi session",
      cwd: handle.meta.cwd,
      projectName,
      created: createdDate.toISOString(),
      modified: modifiedDate.toISOString(),
      runtime: "durable",
    },
    messages,
  };
}

export async function loadDurableSessionCatalog(): Promise<DurableSessionCatalogItem[]> {
  const runtime = await getDurableRuntime();
  if (!runtime) return [];
  const items: DurableSessionCatalogItem[] = [];

  for (const meta of Object.values(runtime.index.sessions)) {
    const conversation = await runtime.harness.conversation(
      meta.conversationId as ConversationId,
      runtime.context,
    );
    if (!conversation) continue;
    const entries = await readDurableEntries(conversation, runtime.context);
    const firstMessage = getFirstDurableUserMessage(entries);
    const latestTimestamp = getLatestDurableTimestamp(entries);
    const modifiedDate =
      latestTimestamp > 0
        ? new Date(Math.max(latestTimestamp, Date.parse(meta.modified) || 0))
        : new Date(meta.modified);
    items.push({
      id: meta.id,
      cwd: meta.cwd,
      name: meta.name,
      firstMessage,
      messageCount: countDurableMessages(entries),
      created: new Date(meta.created),
      modified: modifiedDate,
    });
  }

  return items;
}

export async function renameDurableSession(sessionId: string, name: string): Promise<boolean> {
  const found = await getDurableSessionMeta(sessionId);
  if (!found) return false;
  found.meta.name = name.trim();
  found.meta.modified = new Date().toISOString();
  saveIndex(found.runtime);
  return true;
}

export async function updateDurableSessionMeta(
  sessionId: string,
  patch: Partial<Pick<DurableSessionMeta, "name" | "provider" | "modelId" | "cwd">>,
): Promise<void> {
  const found = await getDurableSessionMeta(sessionId);
  if (!found) return;
  Object.assign(found.meta, patch);
  found.meta.modified = new Date().toISOString();
  saveIndex(found.runtime);
}

export async function deleteDurableSessionsByCwd(cwd: string): Promise<string[]> {
  const runtime = await getDurableRuntime();
  if (!runtime) return [];
  const deleted: string[] = [];
  for (const [id, meta] of Object.entries(runtime.index.sessions)) {
    if (meta.cwd === cwd) {
      delete runtime.index.sessions[id];
      deleted.push(id);
    }
  }
  if (deleted.length > 0) saveIndex(runtime);
  return deleted;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function loadDurableSessionContextUsage(sessionId: string): Promise<{
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
} | null> {
  const handle = await getDurableSessionHandle(sessionId);
  if (!handle) return null;
  const entries = await readDurableEntries(handle.conversation, handle.runtime.context);

  let usage:
    | { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }
    | undefined;
  let provider = handle.meta.provider;
  let modelId = handle.meta.modelId;

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.kind !== "pi.assistant") continue;
    const message: unknown = entry.model?.[0];
    if (!isRecord(message) || message.role !== "assistant") continue;
    if (isRecord(message.usage)) {
      usage = message.usage as {
        input?: number;
        output?: number;
        cacheRead?: number;
        cacheWrite?: number;
      };
    }
    if (typeof message.provider === "string") provider = message.provider;
    if (typeof message.model === "string") modelId = message.model;
    if (usage) break;
  }

  if (!usage || !provider || !modelId) return null;
  const model = handle.runtime.modelRegistry.find(provider, modelId);
  if (!model) return null;

  const tokens =
    (typeof usage.input === "number" ? usage.input : 0) +
    (typeof usage.output === "number" ? usage.output : 0) +
    (typeof usage.cacheRead === "number" ? usage.cacheRead : 0) +
    (typeof usage.cacheWrite === "number" ? usage.cacheWrite : 0);
  const contextWindow = model.contextWindow;
  const percent = contextWindow > 0 ? (tokens / contextWindow) * 100 : null;
  return { tokens, contextWindow, percent };
}
