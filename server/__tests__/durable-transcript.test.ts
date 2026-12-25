import { describe, expect, it } from "vite-plus/test";
import type { EntryRecord } from "@earendil-works/pi-durable";
import {
  countDurableMessages,
  durableEntriesToHistory,
  getDurableEntryText,
  getFirstDurableUserMessage,
} from "../utils/durable-transcript.js";

function entry(id: number, kind: string, model: unknown[], data?: unknown): EntryRecord {
  return { id, kind, model, ...(data === undefined ? {} : { data }) } as unknown as EntryRecord;
}

describe("durableEntriesToHistory", () => {
  it("maps users, steering, assistant blocks, and merged tool results", () => {
    const entries = [
      entry(1, "pi.user", [{ role: "user", content: "Hello", timestamp: 10 }]),
      entry(2, "workspace.steering", [{ role: "user", content: "Focus on tests", timestamp: 11 }]),
      entry(3, "pi.assistant", [
        {
          role: "assistant",
          provider: "faux",
          model: "alpha",
          timestamp: 12,
          content: [
            { type: "thinking", thinking: "Considering" },
            { type: "text", text: "Running a tool" },
            { type: "toolCall", id: "call-1", name: "read", arguments: { path: "a.ts" } },
          ],
        },
      ]),
      entry(4, "pi.tool-result", [
        {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "read",
          content: [{ type: "text", text: "file contents" }],
          isError: false,
          timestamp: 13,
        },
      ]),
    ];

    const history = durableEntriesToHistory(entries);
    expect(history.map((message) => message.role)).toEqual([
      "user",
      "steering",
      "thinking",
      "assistant",
      "tool",
    ]);

    const tool = history.find((message) => message.role === "tool");
    expect(tool).toMatchObject({
      toolCallId: "call-1",
      toolName: "read",
      content: "file contents",
      isError: false,
    });
    expect(tool && "arguments" in tool ? tool.arguments : "").toContain("a.ts");
    expect(getFirstDurableUserMessage(entries)).toBe("Hello");
    expect(getDurableEntryText(entries[2])).toBe("Running a tool");
    expect(countDurableMessages(entries)).toBe(4);
  });

  it("maps compaction and reset entries to summaries", () => {
    const history = durableEntriesToHistory([
      entry(5, "pi.compaction", [
        {
          role: "user",
          content: [{ type: "text", text: "Summary text" }],
          timestamp: 20,
        },
      ]),
      entry(6, "pi.reset", [
        {
          role: "user",
          content: "Handoff note",
          timestamp: 21,
        },
      ]),
    ]);

    expect(history).toEqual([
      expect.objectContaining({
        role: "summary",
        summaryType: "compaction",
        content: "Summary text",
      }),
      expect.objectContaining({
        role: "summary",
        summaryType: "custom",
        content: "Handoff note",
      }),
    ]);
  });
});
