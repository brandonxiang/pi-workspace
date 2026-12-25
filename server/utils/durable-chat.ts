import type { ServerResponse } from "node:http";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type {
  AgentChange,
  ConversationView,
  EntryId,
  EntryRecord,
  SettledSubmissionRecord,
  Submission,
  WatchHandle,
} from "@earendil-works/pi-durable";
import type { ImageContent } from "./chat-validation.js";
import { getModelSupportsImages } from "./chat-validation.js";
import { getMissingAuthMessage } from "./auth.js";
import { sendEvent } from "./helpers.js";
import { readDurableAssistantContent, readLiveMessageProgress } from "./durable-transcript.js";
import {
  readDurableEntries,
  updateDurableSessionMeta,
  type DurableSessionHandle,
} from "./durable-runtime.js";

const ALLOWED_THINKING_LEVELS = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

export class DurableRequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "DurableRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, key: string): string | undefined {
  return isRecord(value) && typeof value[key] === "string" ? value[key] : undefined;
}

function getLiveState(view: ConversationView): Record<string, unknown> {
  const docs = view.docs as Record<string, unknown>;
  const live = docs ? docs["pi.live"] : undefined;
  return isRecord(live) ? live : {};
}

function hasToolCallEntry(entry: EntryRecord): boolean {
  const message: unknown = entry.model?.[0];
  if (!isRecord(message) || !Array.isArray(message.content)) return false;
  return (message.content as unknown[]).some((item) => isRecord(item) && item.type === "toolCall");
}

function resolveDurableModel(
  handle: DurableSessionHandle,
  provider?: string,
  modelId?: string,
): {
  model: ReturnType<DurableSessionHandle["runtime"]["modelRegistry"]["find"]> & object;
  provider: string;
  modelId: string;
} {
  const resolvedProvider = provider?.trim() || handle.meta.provider || "openai";
  const resolvedModelId = modelId?.trim() || handle.meta.modelId || "gpt-4o-mini";
  const model = handle.runtime.modelRegistry.find(resolvedProvider, resolvedModelId);
  if (!model) {
    throw new DurableRequestError(400, `Unknown model: ${resolvedProvider}/${resolvedModelId}`);
  }
  if (!handle.runtime.modelRegistry.hasConfiguredAuth(model)) {
    throw new DurableRequestError(500, getMissingAuthMessage(model.provider || resolvedProvider));
  }
  return {
    model,
    provider: model.provider || resolvedProvider,
    modelId: model.id || resolvedModelId,
  };
}

export async function validateDurableImageSupport(
  handle: DurableSessionHandle,
  provider?: string,
  modelId?: string,
): Promise<void> {
  const resolved = resolveDurableModel(handle, provider, modelId);
  if (!getModelSupportsImages(resolved.model)) {
    throw new DurableRequestError(
      400,
      `Model ${resolved.provider}/${resolved.modelId} does not support image input`,
    );
  }
}

export async function configureDurableConversation(
  handle: DurableSessionHandle,
  options: {
    provider?: string;
    modelId?: string;
    thinkingLevel?: string;
    instructions?: string;
  },
): Promise<{ provider: string; modelId: string }> {
  const resolved = resolveDurableModel(handle, options.provider, options.modelId);
  const change: AgentChange = {
    model: { provider: resolved.provider, modelId: resolved.modelId },
    cwd: handle.meta.cwd,
    ...(options.thinkingLevel && ALLOWED_THINKING_LEVELS.has(options.thinkingLevel)
      ? { thinkingLevel: options.thinkingLevel as NonNullable<AgentChange["thinkingLevel"]> }
      : {}),
    ...(options.instructions?.trim() ? { instructions: options.instructions.trim() } : {}),
  };

  await handle.conversation.configure(change, handle.runtime.context);

  if (handle.meta.provider !== resolved.provider || handle.meta.modelId !== resolved.modelId) {
    await updateDurableSessionMeta(handle.meta.id, {
      provider: resolved.provider,
      modelId: resolved.modelId,
    });
  }

  return { provider: resolved.provider, modelId: resolved.modelId };
}

export function buildDurableInputContent(
  prompt: string,
  images: ImageContent[],
): string | unknown[] {
  if (images.length === 0) return prompt;
  return [
    { type: "text", text: prompt },
    ...images.map((image) => ({
      type: "image" as const,
      data: image.data,
      mimeType: image.mimeType,
    })),
  ];
}

export async function submitDurableSteer(
  handle: DurableSessionHandle,
  options: {
    prompt: string;
    images: ImageContent[];
    provider?: string;
    modelId?: string;
    thinkingLevel?: string;
    instructions?: string;
  },
): Promise<{ ok: true; submissionId: string }> {
  await configureDurableConversation(handle, options);
  const submission = await handle.conversation.submit(
    {
      type: "input",
      content: buildDurableInputContent(options.prompt, options.images) as never,
      whenBusy: "steer",
      entry: { kind: "workspace.steering", data: { steering: true } },
    },
    handle.runtime.context,
  );
  return { ok: true, submissionId: String(submission.id) };
}

export async function submitDurableFollowUp(
  handle: DurableSessionHandle,
  options: {
    prompt: string;
    images: ImageContent[];
    provider?: string;
    modelId?: string;
    thinkingLevel?: string;
    instructions?: string;
  },
): Promise<{ ok: true; submissionId: string; status: string }> {
  await configureDurableConversation(handle, options);
  const submission = await handle.conversation.submit(
    {
      type: "input",
      content: buildDurableInputContent(options.prompt, options.images) as never,
      whenBusy: "followUp",
    },
    handle.runtime.context,
  );
  const record = await submission.status(handle.runtime.context);
  return { ok: true, submissionId: String(submission.id), status: record.status };
}

function createLiveProgressEmitter(raw: ServerResponse) {
  let emittedText = "";
  let emittedThinking = "";
  let lastAttempt: number | undefined;

  function emitNext(previous: string, next: string): { delta: string; next: string } {
    if (!next) return { delta: "", next: previous };
    if (!previous) return { delta: next, next };
    if (next.startsWith(previous)) {
      return { delta: next.slice(previous.length), next };
    }
    return { delta: "", next: previous };
  }

  return {
    process(view: ConversationView) {
      const live = getLiveState(view);
      const generation = isRecord(live.generation) ? live.generation : undefined;
      if (!generation) return;

      const attempt = typeof generation.attempt === "number" ? generation.attempt : undefined;
      if (attempt !== lastAttempt) {
        lastAttempt = attempt;
        emittedText = "";
        emittedThinking = "";
      }

      const progress = readLiveMessageProgress(generation.message);
      if (progress.thinking) {
        const thinking = emitNext(emittedThinking, progress.thinking);
        emittedThinking = thinking.next;
        if (thinking.delta) sendEvent(raw, { type: "thinking", delta: thinking.delta });
      }
      if (progress.text) {
        const text = emitNext(emittedText, progress.text);
        emittedText = text.next;
        if (text.delta) sendEvent(raw, { type: "delta", delta: text.delta });
      }
    },
    reset() {
      emittedText = "";
      emittedThinking = "";
      lastAttempt = undefined;
    },
  };
}

function buildDoneEvent(
  entry: EntryRecord | undefined,
  fallbackProvider: string,
  fallbackModel: string,
): {
  type: "done";
  message: {
    role: "assistant";
    content: string;
    provider: string;
    model: string;
    timestamp: number;
  };
} {
  let content = "";
  let provider = fallbackProvider;
  let model = fallbackModel;
  let timestamp = Date.now();

  const message: unknown = entry?.model?.[0];
  if (isRecord(message)) {
    const normalized = readDurableAssistantContent(message.content);
    content = normalized.text;
    if (typeof message.provider === "string") provider = message.provider;
    if (typeof message.model === "string") model = message.model;
    if (typeof message.timestamp === "number" && Number.isFinite(message.timestamp)) {
      timestamp = message.timestamp;
    }
  }

  return {
    type: "done",
    message: { role: "assistant", content, provider, model, timestamp },
  };
}

function formatDetail(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function describeFailure(reason: string, detail: unknown): string {
  if (reason === "model_error") {
    const text = formatDetail(detail);
    return text || "Model request failed.";
  }
  const text = formatDetail(detail);
  if (text) return `Run ended without an answer (${reason}): ${text}`;
  return `Run ended without an answer (${reason}).`;
}

function describeUnanswered(settled: SettledSubmissionRecord): string {
  const record = settled as unknown as { reason?: unknown; detail?: unknown };
  const reason = typeof record.reason === "string" ? record.reason : "unknown";
  if (record.detail === undefined && reason === "unknown") {
    return "Run ended without an answer.";
  }
  return describeFailure(reason, record.detail);
}

function describeRunFailure(failure: unknown): string {
  if (!isRecord(failure)) return "Run failed.";
  const reason = readString(failure, "reason") || "unknown";
  return describeFailure(reason, failure.detail);
}

function readFailureKey(view: ConversationView): string | undefined {
  const live = getLiveState(view);
  const failure = live.runFailure;
  if (!isRecord(failure)) return undefined;
  const taskId = failure.taskId;
  const reason = failure.reason;
  if (taskId === undefined && reason === undefined) return undefined;
  return `${formatDetail(taskId)}:${formatDetail(reason)}`;
}

async function readAnswerEntry(
  handle: DurableSessionHandle,
  answerId: EntryId,
): Promise<EntryRecord | undefined> {
  const page = await handle.conversation.entries(
    { minEntryId: answerId, maxEntryId: answerId, order: "ascending" },
    1,
    undefined,
    handle.runtime.context,
  );
  if (page.items[0]) return page.items[0];
  const entries = await readDurableEntries(handle.conversation, handle.runtime.context);
  return entries.find((entry) => entry.id === answerId);
}

async function conversationHasPendingSubmissions(handle: DurableSessionHandle): Promise<boolean> {
  const inspection = await handle.runtime.harness.inspect(handle.runtime.context);
  return inspection.submissions.some(
    (submission) =>
      submission.conversationId === handle.conversation.id &&
      (submission.status === "queued" || submission.status === "placed"),
  );
}

function hasActiveRun(view: ConversationView): boolean {
  const live = getLiveState(view);
  return live.run !== undefined;
}

export async function prepareDurableWatch(handle: DurableSessionHandle): Promise<{
  active: boolean;
  watch: WatchHandle<ConversationView>;
}> {
  const watch = await handle.conversation.watch(handle.runtime.context, { min: 50, max: 100 });
  const active = hasActiveRun(watch.value) || (await conversationHasPendingSubmissions(handle));
  if (!active) {
    await watch.stop();
  }
  return { active, watch };
}

export function writeDurableSseHeaders(raw: ServerResponse): void {
  raw.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
}

export async function streamDurableChat(options: {
  handle: DurableSessionHandle;
  raw: ServerResponse;
  prompt: string;
  images: ImageContent[];
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  instructions?: string;
}): Promise<void> {
  const { handle, raw } = options;
  let watch: WatchHandle<ConversationView> | undefined;
  let onRawClose: (() => void) | undefined;

  try {
    const resolved = await configureDurableConversation(handle, options);
    const context = handle.runtime.context;

    watch = await handle.conversation.watch(context, { min: 50, max: 100 });
    const emitter = createLiveProgressEmitter(raw);
    emitter.process(watch.value);

    let resolveFinish!: () => void;
    const finishPromise = new Promise<void>((resolve) => {
      resolveFinish = resolve;
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolveFinish();
    };
    onRawClose = () => finish();
    raw.once("close", onRawClose);

    watch.start(async (call) => {
      if (finished) return;
      if (call.kind === "failed") {
        sendEvent(raw, { type: "error", error: "Durable conversation watch failed." });
        finish();
        return;
      }
      emitter.process(call.value);
    });

    const submission: Submission = await handle.conversation.submit(
      {
        type: "input",
        content: buildDurableInputContent(options.prompt, options.images) as never,
      },
      context,
    );

    void submission
      .wait(context)
      .then(async (settled) => {
        if (finished) return;
        if (settled.status === "done") {
          const answerId = (settled as unknown as { answer?: unknown }).answer;
          const answerEntry =
            typeof answerId === "number"
              ? await readAnswerEntry(handle, answerId as EntryId)
              : undefined;
          if (!finished) {
            sendEvent(raw, buildDoneEvent(answerEntry, resolved.provider, resolved.modelId));
          }
        } else {
          sendEvent(raw, { type: "error", error: describeUnanswered(settled) });
        }
        finish();
      })
      .catch((error) => {
        if (finished) return;
        sendEvent(raw, {
          type: "error",
          error: error instanceof Error ? error.message : "Durable chat failed.",
        });
        finish();
      });

    await finishPromise;
  } catch (error) {
    sendEvent(raw, {
      type: "error",
      error: error instanceof Error ? error.message : "Unexpected server error",
    });
  } finally {
    if (onRawClose) raw.off("close", onRawClose);
    if (watch) await watch.stop().catch(() => {});
  }
}

export async function streamDurableWatch(options: {
  handle: DurableSessionHandle;
  raw: ServerResponse;
  watch: WatchHandle<ConversationView>;
}): Promise<void> {
  const { handle, raw, watch } = options;
  const context = BACKGROUND_CONTEXT;
  let onRawClose: (() => void) | undefined;

  try {
    const agent = await handle.conversation.agent(context).catch(() => undefined);
    const fallbackProvider = handle.meta.provider || agent?.model?.provider || "unknown";
    const fallbackModel = handle.meta.modelId || agent?.model?.modelId || "unknown";

    let lastAssistantId = 0;
    for (const entry of watch.value.entries) {
      if (entry.kind !== "pi.assistant") continue;
      const numericId = Number(entry.id);
      if (Number.isFinite(numericId)) lastAssistantId = Math.max(lastAssistantId, numericId);
    }
    let lastFailureKey = readFailureKey(watch.value);
    const emitter = createLiveProgressEmitter(raw);

    let resolveFinish!: () => void;
    const finishPromise = new Promise<void>((resolve) => {
      resolveFinish = resolve;
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolveFinish();
    };
    onRawClose = () => finish();
    raw.once("close", onRawClose);

    emitter.process(watch.value);

    watch.start(async (call) => {
      if (finished) return;
      if (call.kind === "failed") {
        sendEvent(raw, { type: "error", error: "Durable conversation watch failed." });
        finish();
        return;
      }

      const view = call.value;
      emitter.process(view);

      const newAssistantEntries = view.entries
        .filter((entry) => {
          if (entry.kind !== "pi.assistant") return false;
          const numericId = Number(entry.id);
          return Number.isFinite(numericId) && numericId > lastAssistantId;
        })
        .sort((a, b) => Number(a.id) - Number(b.id));

      for (const entry of newAssistantEntries) {
        lastAssistantId = Math.max(lastAssistantId, Number(entry.id));
        if (hasToolCallEntry(entry)) continue;
        sendEvent(raw, buildDoneEvent(entry, fallbackProvider, fallbackModel));
        emitter.reset();
      }

      const failureKey = readFailureKey(view);
      if (failureKey && failureKey !== lastFailureKey) {
        const live = getLiveState(view);
        sendEvent(raw, { type: "error", error: describeRunFailure(live.runFailure) });
      }
      lastFailureKey = failureKey;

      if (!hasActiveRun(view) && !(await conversationHasPendingSubmissions(handle))) {
        finish();
      }
    });

    await finishPromise;
  } catch (error) {
    sendEvent(raw, {
      type: "error",
      error: error instanceof Error ? error.message : "Durable watch failed.",
    });
  } finally {
    if (onRawClose) raw.off("close", onRawClose);
    await watch.stop().catch(() => {});
  }
}
