import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import {
  isDurablePiSession,
  loadDurableSessionCatalog,
  loadDurableSessionDetailById,
  type DurableSessionCatalogItem,
} from "./durable-runtime.js";

/**
 * Session data types and grouping utilities for Pi sessions.
 */

/* ─── Session State Machine ─── */

export type SessionStatus = "initializing" | "in_progress" | "pending_review" | "completed";

export type SessionStatusMap = Record<string, SessionStatus>;

/** Default path for the session status file, relative to the agent dir. */
export const STATUS_FILENAME = "session-status.json";

export const STATUS_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  initializing: ["in_progress"],
  in_progress: ["pending_review", "completed"],
  pending_review: ["completed"],
  completed: ["in_progress"],
};

export const VALID_STATUSES = new Set<SessionStatus>([
  "initializing",
  "in_progress",
  "pending_review",
  "completed",
]);

export function getStatusFilePath(agentDir: string): string {
  return join(agentDir, STATUS_FILENAME);
}

export function readSessionStatuses(agentDir: string): SessionStatusMap {
  const filePath = getStatusFilePath(agentDir);
  try {
    if (!existsSync(filePath)) return {};
    const raw = readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as { version?: number; statuses?: Record<string, string> };
    if (!parsed || typeof parsed !== "object") return {};
    const statuses = parsed.statuses;
    if (!statuses || typeof statuses !== "object") return {};

    const result: SessionStatusMap = {};
    for (const [id, status] of Object.entries(statuses)) {
      if (VALID_STATUSES.has(status as SessionStatus)) {
        result[id] = status as SessionStatus;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeSessionStatuses(agentDir: string, statuses: SessionStatusMap): void {
  const filePath = getStatusFilePath(agentDir);
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const data = JSON.stringify({ version: 1, statuses }, null, 2);
  writeFileSync(filePath, data, "utf-8");
}

export function isValidStatusTransition(from: SessionStatus, to: SessionStatus): boolean {
  if (!VALID_STATUSES.has(from) || !VALID_STATUSES.has(to)) return false;
  if (from === to) return false;
  const allowed = STATUS_TRANSITIONS[from];
  return allowed.includes(to);
}

export function mergeStatusIntoSessions<T extends { id: string; messageCount: number }>(
  sessions: readonly T[],
  statuses: SessionStatusMap,
): (T & { status: SessionStatus })[] {
  return sessions.map((session) => {
    const stored = statuses[session.id];
    if (stored && VALID_STATUSES.has(stored)) {
      return { ...session, status: stored };
    }
    // Default: no messages → initializing, has messages → pending_review
    const status: SessionStatus = session.messageCount === 0 ? "initializing" : "pending_review";
    return { ...session, status };
  });
}

export interface PiSessionSummary {
  id: string;
  name?: string;
  firstMessage: string;
  messageCount: number;
  created: string;
  modified: string;
  status: SessionStatus;
}

export interface PiSessionProject {
  name: string;
  path: string;
  sessions: PiSessionSummary[];
}

interface RawSessionInfo {
  id: string;
  path: string;
  cwd: string;
  name?: string;
  created: Date;
  modified: Date;
  messageCount: number;
  firstMessage: string;
}

interface PiSessionEntryLike {
  type: string;
  id: string;
  timestamp: string;
  message?: unknown;
  summary?: string;
}

interface PiToolCallContent {
  type: "toolCall";
  id: string;
  name: string;
  arguments?: unknown;
}

interface PiTextContent {
  type: "text";
  text: string;
}

interface PiImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

interface PiThinkingContent {
  type: "thinking";
  thinking: string;
}

interface PiSessionMessageLike {
  role: string;
  timestamp?: number;
  content?: unknown;
  provider?: string;
  model?: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  command?: string;
  output?: string;
  exitCode?: number;
  cancelled?: boolean;
  truncated?: boolean;
  display?: boolean;
  customType?: string;
}

export interface PiBranchModel {
  provider: string;
  modelId: string;
}

export interface PiHistoryImage {
  id: string;
  name: string;
  mimeType: string;
  data: string;
}

export type PiHistoryMessage =
  | {
      id: string;
      role: "user";
      content: string;
      images?: PiHistoryImage[];
      timestamp: number;
    }
  | {
      id: string;
      role: "steering";
      content: string;
      timestamp: number;
    }
  | {
      id: string;
      role: "assistant";
      content: string;
      provider?: string;
      model?: string;
      timestamp: number;
    }
  | {
      id: string;
      role: "thinking";
      content: string;
      timestamp: number;
    }
  | {
      id: string;
      role: "tool";
      toolCallId?: string;
      toolName: string;
      arguments?: string;
      content: string;
      isError: boolean;
      expandable: true;
      timestamp: number;
    }
  | {
      id: string;
      role: "summary";
      summaryType: "compaction" | "branch" | "custom";
      title: string;
      content: string;
      timestamp: number;
    };

export interface PiSessionDetailResponse {
  session: {
    id: string;
    name: string;
    cwd: string;
    projectName: string;
    created: string;
    modified: string;
    runtime?: "durable";
  };
  messages: PiHistoryMessage[];
}

const MAX_FIRST_MESSAGE_LENGTH = 120;
const MAX_TOOL_CONTENT_LENGTH = 12_000;
const PI_SESSION_CATALOG_CACHE_TTL_MS = 1_000;

export function createAsyncSnapshotCache<T>({
  load,
  now = Date.now,
  ttlMs,
}: {
  load: () => Promise<T>;
  now?: () => number;
  ttlMs: number;
}) {
  let cachedSnapshot: { value: T; loadedAt: number } | null = null;
  let inFlightLoad: Promise<T> | null = null;

  return {
    async get() {
      const currentTime = now();
      if (cachedSnapshot && currentTime - cachedSnapshot.loadedAt < ttlMs) {
        return cachedSnapshot.value;
      }

      if (inFlightLoad) {
        return inFlightLoad;
      }

      inFlightLoad = load()
        .then((value) => {
          cachedSnapshot = {
            value,
            loadedAt: now(),
          };
          return value;
        })
        .finally(() => {
          inFlightLoad = null;
        });

      return inFlightLoad;
    },
    invalidate() {
      cachedSnapshot = null;
    },
  };
}

const piSessionCatalogCache = createAsyncSnapshotCache<RawSessionInfo[]>({
  load: async () => (await SessionManager.listAll()) as RawSessionInfo[],
  ttlMs: PI_SESSION_CATALOG_CACHE_TTL_MS,
});

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength) + "…";
}

/** Truncate a session first message for display, appending "…" when cut. */
export function truncateFirstMessage(text: string): string {
  return truncate(text, MAX_FIRST_MESSAGE_LENGTH);
}

function extractProjectName(cwd: string): string {
  if (!cwd) return "(unknown)";
  const parts = cwd.replace(/\/$/, "").split("/");
  return parts[parts.length - 1] || "(unknown)";
}

function toIsoString(date: Date): string {
  return date.toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, key: string) {
  return isRecord(value) && typeof value[key] === "string" ? value[key] : undefined;
}

function toTimestamp(value: unknown, fallback: string) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  const parsed = Date.parse(fallback);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function stringifyContent(value: string) {
  return truncate(value, MAX_TOOL_CONTENT_LENGTH);
}

function isTextContent(value: unknown): value is PiTextContent {
  return isRecord(value) && value.type === "text" && typeof value.text === "string";
}

function isImageContent(value: unknown): value is PiImageContent {
  return (
    isRecord(value) &&
    value.type === "image" &&
    typeof value.data === "string" &&
    typeof value.mimeType === "string"
  );
}

function isThinkingContent(value: unknown): value is PiThinkingContent {
  return isRecord(value) && value.type === "thinking" && typeof value.thinking === "string";
}

function isToolCallContent(value: unknown): value is PiToolCallContent {
  return (
    isRecord(value) &&
    value.type === "toolCall" &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

function normalizeRichContent(
  content: unknown,
  entryId: string,
): { text: string; thinking: string; images: PiHistoryImage[]; toolCalls: PiToolCallContent[] } {
  if (typeof content === "string") {
    return { text: content, thinking: "", images: [], toolCalls: [] };
  }

  if (!Array.isArray(content)) {
    return { text: "", thinking: "", images: [], toolCalls: [] };
  }

  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const images: PiHistoryImage[] = [];
  const toolCalls: PiToolCallContent[] = [];
  let imageIndex = 0;

  for (const item of content) {
    if (isTextContent(item)) {
      textParts.push(item.text);
      continue;
    }

    if (isImageContent(item)) {
      imageIndex += 1;
      images.push({
        id: `${entryId}-image-${imageIndex - 1}`,
        data: item.data,
        mimeType: item.mimeType,
        name: `Pi session image ${imageIndex}`,
      });
      continue;
    }

    if (isToolCallContent(item)) {
      toolCalls.push(item);
      continue;
    }

    if (isThinkingContent(item)) {
      thinkingParts.push(item.thinking);
      continue;
    }
  }

  return {
    text: textParts.join("\n\n").trim(),
    thinking: thinkingParts.join(""),
    images,
    toolCalls,
  };
}

function formatToolArguments(argumentsValue: unknown) {
  if (typeof argumentsValue === "string") return stringifyContent(argumentsValue);

  try {
    return stringifyContent(JSON.stringify(argumentsValue ?? {}, null, 2));
  } catch {
    return "{}";
  }
}

function normalizeContentToText(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .filter((item) => isTextContent(item))
    .map((item) => item.text)
    .join("\n\n")
    .trim();
}

function toCustomSummaryTitle(customType?: string) {
  if (!customType) return "Custom Note";

  const normalized = customType
    .replace(/[-_]+/g, " ")
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());

  return normalized ? `Custom ${normalized}` : "Custom Note";
}

function normalizeMessageEntry(entry: PiSessionEntryLike): PiHistoryMessage[] {
  const message = entry.message as PiSessionMessageLike | undefined;
  if (!message || typeof message.role !== "string") return [];

  const timestamp = toTimestamp(message.timestamp, entry.timestamp);

  if (message.role === "user") {
    const normalized = normalizeRichContent(message.content, entry.id);
    return [
      {
        id: entry.id,
        role: "user",
        content: normalized.text,
        images: normalized.images.length > 0 ? normalized.images : undefined,
        timestamp,
      },
    ];
  }

  if (message.role === "assistant") {
    const normalized = normalizeRichContent(message.content, entry.id);
    const result: PiHistoryMessage[] = [];

    if (normalized.thinking) {
      result.push({
        id: `${entry.id}:thinking`,
        role: "thinking",
        content: normalized.thinking,
        timestamp,
      });
    }

    if (normalized.text) {
      result.push({
        id: entry.id,
        role: "assistant",
        content: normalized.text,
        provider: message.provider,
        model: message.model,
        timestamp,
      });
    }

    for (const toolCall of normalized.toolCalls) {
      result.push({
        id: `${entry.id}:${toolCall.id}`,
        role: "tool",
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        arguments: formatToolArguments(toolCall.arguments),
        content: "",
        isError: false,
        expandable: true,
        timestamp,
      });
    }

    return result;
  }

  if (message.role === "toolResult") {
    return [
      {
        id: entry.id,
        role: "tool",
        toolCallId: message.toolCallId,
        toolName: message.toolName || "tool",
        content: stringifyContent(normalizeContentToText(message.content)),
        isError: Boolean(message.isError),
        expandable: true,
        timestamp,
      },
    ];
  }

  if (message.role === "bashExecution") {
    return [
      {
        id: entry.id,
        role: "tool",
        toolName: "bash",
        arguments: message.command || "",
        content: stringifyContent(message.output || ""),
        isError: typeof message.exitCode === "number" ? message.exitCode !== 0 : false,
        expandable: true,
        timestamp,
      },
    ];
  }

  if (message.role === "custom") {
    if (!message.display) return [];

    if (message.customType === "steering") {
      return [
        {
          id: entry.id,
          role: "steering",
          content: normalizeContentToText(message.content),
          timestamp,
        },
      ];
    }

    return [
      {
        id: entry.id,
        role: "summary",
        summaryType: "custom",
        title: toCustomSummaryTitle(message.customType),
        content: normalizeContentToText(message.content) || "",
        timestamp,
      },
    ];
  }

  if (message.role === "branchSummary") {
    return [
      {
        id: entry.id,
        role: "summary",
        summaryType: "branch",
        title: "Branch Summary",
        content: readString(message, "summary") || "",
        timestamp,
      },
    ];
  }

  if (message.role === "compactionSummary") {
    return [
      {
        id: entry.id,
        role: "summary",
        summaryType: "compaction",
        title: "Compaction Summary",
        content: readString(message, "summary") || "",
        timestamp,
      },
    ];
  }

  return [];
}

function normalizeSummaryEntry(entry: PiSessionEntryLike): PiHistoryMessage[] {
  const timestamp = toTimestamp(undefined, entry.timestamp);
  const summary = entry.summary || "";

  if (entry.type === "compaction") {
    return [
      {
        id: entry.id,
        role: "summary",
        summaryType: "compaction",
        title: "Compaction Summary",
        content: summary,
        timestamp,
      },
    ];
  }

  if (entry.type === "branch_summary") {
    return [
      {
        id: entry.id,
        role: "summary",
        summaryType: "branch",
        title: "Branch Summary",
        content: summary,
        timestamp,
      },
    ];
  }

  return [];
}

export function groupSessionsByProject(rawSessions: RawSessionInfo[]): PiSessionProject[] {
  const groups = new Map<string, { path: string; sessions: RawSessionInfo[] }>();

  for (const session of rawSessions) {
    const key = session.cwd || "";
    if (!groups.has(key)) {
      groups.set(key, { path: session.cwd, sessions: [] });
    }
    groups.get(key)!.sessions.push(session);
  }

  const projects: PiSessionProject[] = [];
  const statuses = readSessionStatuses(getAgentDir());

  for (const [cwd, group] of groups) {
    // Sort sessions within project by modified time descending
    group.sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());

    projects.push({
      name: extractProjectName(cwd),
      path: group.path,
      sessions: group.sessions.map((s) => {
        const stored = statuses[s.id];
        const status: SessionStatus =
          stored && VALID_STATUSES.has(stored)
            ? stored
            : s.messageCount === 0
              ? "initializing"
              : "pending_review";
        return {
          id: s.id,
          name: s.name,
          firstMessage: truncateFirstMessage(s.firstMessage),
          messageCount: s.messageCount,
          created: toIsoString(s.created),
          modified: toIsoString(s.modified),
          status,
        };
      }),
    });
  }

  // Sort projects alphabetically by name
  projects.sort((a, b) => a.name.localeCompare(b.name));

  return projects;
}

export function findSessionById(rawSessions: RawSessionInfo[], sessionId: string) {
  return rawSessions.find((session) => session.id === sessionId) || null;
}

/**
 * Merge an assistant tool call and its tool result into a single tool entry.
 * Both records share a `toolCallId`; the call contributes the arguments and the
 * result contributes the output, so one call shows up as one collapsible item.
 */
function mergeToolCallEntries(messages: PiHistoryMessage[]): PiHistoryMessage[] {
  const merged: PiHistoryMessage[] = [];
  const indexByToolCallId = new Map<string, number>();

  for (const message of messages) {
    if (message.role !== "tool" || !message.toolCallId) {
      merged.push(message);
      continue;
    }

    const existingIndex = indexByToolCallId.get(message.toolCallId);
    if (existingIndex === undefined) {
      indexByToolCallId.set(message.toolCallId, merged.length);
      merged.push(message);
      continue;
    }

    const existing = merged[existingIndex];
    if (existing.role !== "tool") {
      merged.push(message);
      continue;
    }

    merged[existingIndex] = {
      ...existing,
      arguments: existing.arguments ?? message.arguments,
      content: message.content || existing.content,
      isError: message.isError,
    };
  }

  return merged;
}

export function normalizeBranchEntries(entries: PiSessionEntryLike[]): PiHistoryMessage[] {
  const messages = entries.flatMap((entry) => {
    if (entry.type === "message") return normalizeMessageEntry(entry);
    return normalizeSummaryEntry(entry);
  });
  return mergeToolCallEntries(messages);
}

export function inferBranchModel(entries: PiSessionEntryLike[]): PiBranchModel | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];

    if (
      entry.type === "model_change" &&
      typeof readString(entry, "provider") === "string" &&
      typeof readString(entry, "modelId") === "string"
    ) {
      return {
        provider: readString(entry, "provider")!,
        modelId: readString(entry, "modelId")!,
      };
    }

    if (entry.type !== "message") continue;

    const message = entry.message as PiSessionMessageLike | undefined;
    if (
      message?.role === "assistant" &&
      typeof message.provider === "string" &&
      typeof message.model === "string"
    ) {
      return {
        provider: message.provider,
        modelId: message.model,
      };
    }
  }

  return null;
}

export function buildPiSessionDetail(
  session: RawSessionInfo,
  entries: PiSessionEntryLike[],
): PiSessionDetailResponse {
  return {
    session: {
      id: session.id,
      name: session.name?.trim() || session.firstMessage.trim() || "Pi session",
      cwd: session.cwd,
      projectName: extractProjectName(session.cwd),
      created: toIsoString(session.created),
      modified: toIsoString(session.modified),
    },
    messages: normalizeBranchEntries(entries),
  };
}

export function invalidatePiSessionCatalogCache() {
  piSessionCatalogCache.invalidate();
}

function mergeDurableSessionsIntoProjects(
  projects: PiSessionProject[],
  durableSessions: DurableSessionCatalogItem[],
): PiSessionProject[] {
  if (durableSessions.length === 0) return projects;

  const statuses = readSessionStatuses(getAgentDir());
  const groups = new Map<string, PiSessionSummary[]>();
  for (const item of durableSessions) {
    const cwd = item.cwd || "";
    if (!groups.has(cwd)) groups.set(cwd, []);
    const stored = statuses[item.id];
    const status: SessionStatus =
      stored && VALID_STATUSES.has(stored)
        ? stored
        : item.messageCount === 0
          ? "initializing"
          : "pending_review";
    groups.get(cwd)!.push({
      id: item.id,
      name: item.name,
      firstMessage: truncateFirstMessage(item.firstMessage),
      messageCount: item.messageCount,
      created: toIsoString(item.created),
      modified: toIsoString(item.modified),
      status,
    });
  }

  const merged = new Map<string, PiSessionProject>();
  for (const project of projects) {
    merged.set(project.path, { ...project, sessions: [...project.sessions] });
  }
  for (const [cwd, sessions] of groups) {
    const existing = merged.get(cwd);
    if (existing) {
      existing.sessions.push(...sessions);
    } else {
      merged.set(cwd, {
        name: extractProjectName(cwd),
        path: cwd,
        sessions,
      });
    }
  }

  return [...merged.values()]
    .map((project) => ({
      ...project,
      sessions: project.sessions.sort((a, b) => Date.parse(b.modified) - Date.parse(a.modified)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadPiSessionProjects() {
  const [sessions, durableSessions] = await Promise.all([
    piSessionCatalogCache.get(),
    loadDurableSessionCatalog(),
  ]);
  return mergeDurableSessionsIntoProjects(groupSessionsByProject(sessions), durableSessions);
}

export function readAllSessionStatuses(): SessionStatusMap {
  return readSessionStatuses(getAgentDir());
}

export function writeAllSessionStatuses(statuses: SessionStatusMap): void {
  writeSessionStatuses(getAgentDir(), statuses);
  invalidatePiSessionCatalogCache();
}

/** Force-set a session's lifecycle status. Skips transition validation (used for auto-transitions). */
export function setSessionLifecycleStatus(
  agentDir: string,
  sessionId: string,
  target: SessionStatus,
): void {
  const statuses = readSessionStatuses(agentDir);
  statuses[sessionId] = target;
  writeSessionStatuses(agentDir, statuses);
}

/** Convenience: set lifecycle status using the default agent dir, with cache invalidation. */
export function setSessionLifecycleStatusDefault(sessionId: string, target: SessionStatus): void {
  setSessionLifecycleStatus(getAgentDir(), sessionId, target);
  invalidatePiSessionCatalogCache();
}

export async function loadPiSessionDetailById(sessionId: string) {
  if (await isDurablePiSession(sessionId)) {
    return loadDurableSessionDetailById(sessionId);
  }

  const sessions = await piSessionCatalogCache.get();
  const match = findSessionById(sessions, sessionId);
  if (!match) return null;

  const sessionManager = SessionManager.open(match.path);
  return buildPiSessionDetail(match, sessionManager.getBranch() as unknown as PiSessionEntryLike[]);
}

export async function loadPiSessionContextById(sessionId: string) {
  if (await isDurablePiSession(sessionId)) return null;

  const sessions = await piSessionCatalogCache.get();
  const match = findSessionById(sessions, sessionId);
  if (!match) return null;

  const sessionManager = SessionManager.open(match.path);
  const entries = sessionManager.getBranch() as unknown as PiSessionEntryLike[];

  return {
    session: match,
    sessionManager,
    entries,
    model: inferBranchModel(entries),
  };
}
