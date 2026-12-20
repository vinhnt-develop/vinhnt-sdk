import { describe, expect, it, vi } from "vitest";
import type { ChatMessage, ModelProvider } from "@vinhnt-sdk/schema";
import { TwoStageCompactor } from "../src/composite-compactor.js";

const model = (generate: (...args: unknown[]) => unknown): ModelProvider =>
  ({ generate } as unknown as ModelProvider);

const conversation = (n: number): ChatMessage[] =>
  Array.from({ length: n }, (_, i) =>
    i % 5 === 4
      ? ({ role: "tool", content: "t".repeat(2000), toolCallId: `c${i}` } as ChatMessage)
      : ({ role: "user", content: `m${i} ` + "x".repeat(200) } as ChatMessage),
  );

describe("TwoStageCompactor", () => {
  it("prunes then summarizes semantically", async () => {
    const generate = vi.fn(async () => ({ content: "SEMANTIC SUMMARY" }));
    // tokenBudget 0: the kernel decides WHEN to compact; the compactor must
    // not second-guess a forced compaction.
    const compactor = new TwoStageCompactor(model(generate), { tokenBudget: 0 });

    const out = await compactor.compact(conversation(50));

    expect(out.summary.summary).toBe("SEMANTIC SUMMARY");
    expect(out.messages).toHaveLength(24); // head 3 + summary + tail 20
    expect(generate).toHaveBeenCalledOnce();
    // The prompt sent to the summarizer had tool output pruned to <= 500 chars.
    const request = generate.mock.calls[0]![0] as { messages: Array<{ content: string }> };
    const middle = request.messages[1]!.content;
    expect(middle).not.toContain("t".repeat(600));
  });

  it("falls back to the rule-based digest when the model fails", async () => {
    const compactor = new TwoStageCompactor(
      model(async () => {
        throw new Error("provider down");
      }),
      { tokenBudget: 0 },
    );

    const out = await compactor.compact(conversation(50));

    expect(out.messages.length).toBeLessThan(50);
    expect(out.summary.summary).toContain("[Compressed");
  });
});
