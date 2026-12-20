import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@vinhnt-sdk/schema";
import { shouldCompactMessages } from "../src/kernel/compaction.js";

/** ~100 tokens per message (400 chars / 4). */
const messages = (count: number): ChatMessage[] =>
  Array.from({ length: count }, () => ({ role: "user" as const, content: "x".repeat(400) }));

describe("shouldCompactMessages", () => {
  it("uses maxContextTokens from the context budget (not the provider window)", () => {
    const msgs = messages(60); // ~6000 tokens
    expect(
      shouldCompactMessages(
        msgs,
        { contextLimit: 1_000_000 },
        { contextBudget: { maxContextTokens: 4_000, compactionThreshold: 0.75 } },
      ),
    ).toBe(true); // 6000 > 3000
    expect(
      shouldCompactMessages(
        msgs,
        { contextLimit: 1_000_000 },
        { contextBudget: { maxContextTokens: 100_000, compactionThreshold: 0.75 } },
      ),
    ).toBe(false);
  });

  it("falls back to the provider contextLimit when no budget is given", () => {
    const msgs = messages(60);
    expect(
      shouldCompactMessages(msgs, { contextLimit: 6_000 }, { compactionThreshold: 0.75 }),
    ).toBe(true); // 6000 > 4500
  });
});
