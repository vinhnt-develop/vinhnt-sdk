import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@vinhnt-sdk/schema";
import { selectCompactionWindow } from "../src/compaction-window.js";

const msg = (role: string, content: string, extra: Record<string, unknown> = {}): ChatMessage =>
  ({ role, content, ...extra }) as unknown as ChatMessage;

describe("selectCompactionWindow", () => {
  it("pins system messages by role instead of a fixed head count", () => {
    const messages = [
      msg("user", "a"),
      msg("user", "b"),
      msg("user", "c"),
      msg("system", "PINNED INSTRUCTIONS"),
      msg("user", "d"),
      msg("user", "e"),
      msg("user", "f"),
    ];

    const window = selectCompactionWindow(messages, { headCount: 1, tailCount: 1 });

    expect(window.pinned).toHaveLength(1);
    expect(window.pinned[0]!.content).toBe("PINNED INSTRUCTIONS");
    expect(window.middle.map((m) => m.content)).toEqual(["b", "c", "d", "e"]);
  });

  it("extends the tail backwards so a tool result is never split from its call", () => {
    const messages = [
      msg("user", "start"),
      msg("assistant", "", { toolCalls: [{ id: "c1", name: "t", args: {} }] }),
      msg("tool", "R1", { toolCallId: "c1" }),
      msg("assistant", "done"),
    ];

    const window = selectCompactionWindow(messages, { headCount: 1, tailCount: 2 });

    expect(window.tail.map((m) => m.role)).toEqual(["assistant", "tool", "assistant"]);
  });

  it("can disable system pinning", () => {
    const messages = [msg("user", "a"), msg("system", "s"), msg("user", "b")];
    const window = selectCompactionWindow(messages, {
      headCount: 0,
      tailCount: 0,
      pinSystem: false,
      keepFirstUser: false,
    });
    expect(window.pinned).toHaveLength(0);
    expect(window.middle).toHaveLength(3);
  });

  it("pins the first user message (task statement) instead of a fixed head count", () => {
    const messages = [
      msg("user", "TASK: fix categories"),
      msg("assistant", "working"),
      msg("user", "more"),
      msg("assistant", "more work"),
      msg("user", "latest"),
    ];

    const window = selectCompactionWindow(messages, { tailCount: 1 });

    expect(window.head).toHaveLength(0);
    expect(window.pinned.map((m) => m.content)).toEqual(["TASK: fix categories"]);
    expect(window.tail.map((m) => m.content)).toEqual(["latest"]);
    expect(window.middle.map((m) => m.content)).toEqual(["working", "more", "more work"]);
  });
});
