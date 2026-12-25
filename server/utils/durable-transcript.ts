import type { EntryRecord } from "@earendil-works/pi-durable";
import type { PiHistoryImage, PiHistoryMessage } from "./pi-sessions.js";

const MAX_TOOL_CONTENT_LENGTH = 12_000;

type AnyRecord = Record<string, unknown>;
type ToolCallLike = { id: string; name: string; arguments?: unknown };

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, key: string): string | undefined {
  return isRecord(value) && typeof value[key] === "string" ? value[key] : undefined;
}

function isTextContent(value: unknown): value is { type: "text"; text: string } {
  return isRecord(value) && value.type === "text" && typeof value.text === "string";
}

function isImageContent(
  value: unknown,
): value is { type: "image"; data: string; mimeType: string } {
  return (
    isRecord(value) &&
    value.type === "image" &&
    typeof value.data === "string" &&
    typeof value.mimeType === "string"
  );
}

function isThinkingContent(value: unknown): value is { type: "thinking"; thinking: string } {
  return isRecord(value) && value.type === "thinking" && typeof value.thinking === "string";
}

function isToolCallContent(value: unknown): value is ToolCallLike {
  return (
    isRecord(value) &&
    value.type === "toolCall" &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}…`;
}

function formatToolArguments(value: unknown): string {
  if (typeof value === "string") return truncate(value, MAX_TOOL_CONTENT_LENGTH);
  try {
    return truncate(JSON.stringify(value ?? {}, null, 2), MAX_TOOL_CONTENT_LENGTH);
  } catch {
    return "{}";
  }
}

export function normalizeDurableContent(
  content: unknown,
  entryId: string,
): { text: string; thinking: string; images: PiHistoryImage[]; toolCalls: ToolCallLike[] } {
  if (typeof content === "string") {
    return { text: content, thinking: "", images: [], toolCalls: [] };
  }
  if (!Array.isArray(content)) {
    return { text: "", thinking: "", images: [], toolCalls: [] };
  }

  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const images: PiHistoryImage[] = [];
  const toolCalls: ToolCallLike[] = [];
  let imageIndex = 0;

  for (const item of content) {
    if (isTextContent(item)) {
      textParts.push(item.text);
    } else if (isImageContent(item)) {
      imageIndex += 1;
      images.push({
        id: `${entryId}-image-${imageIndex - 1}`,
        data: item.data,
        mimeType: item.mimeType,
        name: `Pi session image ${imageIndex}`,
      });
    } else if (isToolCallContent(item)) {
      toolCalls.push(item);
    } else if (isThinkingContent(item)) {
      thinkingParts.push(item.thinking);
    }
  }

  return {
    text: textParts.join("\n\n").trim(),
    thinking: thinkingParts.join(""),
    images,
    toolCalls,
  };
}

function normalizeContentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isTextContent)
    .map((item) => item.text)
    .join("\n\n")
    .trim();
}

function readMessage(entry: EntryRecord): AnyRecord | undefined {
  const first = entry.model?.[0];
  return isRecord(first) ? first : undefined;
}

function normalizeAssistantText(text: string): string {
  return text.trim();
}

export function durableEntryToHistoryMessages(entry: EntryRecord): PiHistoryMessage[] {
  const message = readMessage(entry);
  if (!message || typeof message.role !== "string") return [];

  const timestamp =
    typeof message.timestamp === "number" && Number.isFinite(message.timestamp)
      ? message.timestamp
      : Date.now();
  const entryId = String(entry.id);

  if (entry.kind === "pi.user" || entry.kind === "workspace.steering") {
    const normalized = normalizeDurableContent(message.content, entryId);
    if (entry.kind === "workspace.steering") {
      return [
        {
          id: entryId,
          role: "steering",
          content: normalized.text,
          timestamp,
        },
      ];
    }
    return [
      {
        id: entryId,
        role: "user",
        content: normalized.text,
        images: normalized.images.length > 0 ? normalized.images : undefined,
        timestamp,
      },
    ];
  }

  if (entry.kind === "pi.assistant" || message.role === "assistant") {
    const normalized = normalizeDurableContent(message.content, entryId);
    const result: PiHistoryMessage[] = [];

    if (normalized.thinking) {
      result.push({
        id: `${entryId}:thinking`,
        role: "thinking",
        content: normalized.thinking,
        timestamp,
      });
    }

    if (normalized.text) {
      result.push({
        id: entryId,
        role: "assistant",
        content: normalizeAssistantText(normalized.text),
        provider: readString(message, "provider"),
        model: readString(message, "model"),
        timestamp,
      });
    }

    for (const toolCall of normalized.toolCalls) {
      result.push({
        id: `${entryId}:${toolCall.id}`,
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

  if (entry.kind === "pi.tool-result" || message.role === "toolResult") {
    return [
      {
        id: entryId,
        role: "tool",
        toolCallId: readString(message, "toolCallId"),
        toolName: readString(message, "toolName") || "tool",
        content: truncate(normalizeContentToText(message.content), MAX_TOOL_CONTENT_LENGTH),
        isError: Boolean(message.isError),
        expandable: true,
        timestamp,
      },
    ];
  }

  if (entry.kind === "pi.compaction") {
    const content = normalizeContentToText(message.content);
    if (!content) return [];
    return [
      {
        id: entryId,
        role: "summary",
        summaryType: "compaction",
        title: "Compaction Summary",
        content,
        timestamp,
      },
    ];
  }

  if (entry.kind === "pi.reset") {
    const content = normalizeContentToText(message.content);
    if (!content) return [];
    return [
      {
        id: entryId,
        role: "summary",
        summaryType: "custom",
        title: "Context Handoff",
        content,
        timestamp,
      },
    ];
  }

  return [];
}

function mergeToolEntries(messages: PiHistoryMessage[]): PiHistoryMessage[] {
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

export function durableEntriesToHistory(entries: readonly EntryRecord[]): PiHistoryMessage[] {
  return mergeToolEntries(entries.flatMap((entry) => durableEntryToHistoryMessages(entry)));
}

export function getDurableEntryText(entry: EntryRecord): string {
  const message = readMessage(entry);
  if (!message) return "";
  return normalizeContentToText(message.content);
}

export function getFirstDurableUserMessage(entries: readonly EntryRecord[]): string {
  for (const entry of entries) {
    if (entry.kind !== "pi.user" && entry.kind !== "workspace.steering") continue;
    const text = getDurableEntryText(entry).trim();
    if (text) return text;
  }
  return "";
}

export function countDurableMessages(entries: readonly EntryRecord[]): number {
  let count = 0;
  for (const entry of entries) {
    if (
      entry.kind === "pi.user" ||
      entry.kind === "workspace.steering" ||
      entry.kind === "pi.assistant" ||
      entry.kind === "pi.tool-result" ||
      entry.kind === "pi.compaction" ||
      entry.kind === "pi.reset"
    ) {
      count += 1;
    }
  }
  return count;
}

export function getLatestDurableTimestamp(entries: readonly EntryRecord[]): number {
  let latest = 0;
  for (const entry of entries) {
    for (const message of entry.model ?? []) {
      if (!isRecord(message)) continue;
      if (typeof message.timestamp === "number" && Number.isFinite(message.timestamp)) {
        latest = Math.max(latest, message.timestamp);
      }
    }
  }
  return latest;
}

export function readDurableAssistantContent(content: unknown): {
  text: string;
  thinking: string;
} {
  const normalized = normalizeDurableContent(content, "live");
  return { text: normalized.text, thinking: normalized.thinking };
}

export function readLiveMessageProgress(message: unknown): { text: string; thinking: string } {
  if (!isRecord(message)) return { text: "", thinking: "" };
  return readDurableAssistantContent(message.content);
}

export function progressDelta(previous: string, next: string): string {
  if (!next) return "";
  if (!previous) return next;
  if (next.startsWith(previous)) return next.slice(previous.length);
  return "";
}
