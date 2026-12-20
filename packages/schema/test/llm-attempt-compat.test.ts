import { describe, expect, it } from "vitest";
import {
  LlmRequestDataSchema,
  LlmResponseDataSchema,
  ThinkingCompletedDataSchema,
} from "../src/contracts/schema/run-event.js";

describe("LLM attempt telemetry compatibility", () => {
  it("continues to parse historical request and response events without attempt metadata", () => {
    expect(LlmRequestDataSchema.parse({ step: 0, model: "gemini-2.5-flash" })).toEqual({
      step: 0,
      model: "gemini-2.5-flash",
    });
    expect(LlmResponseDataSchema.parse({
      content: "ok",
      usage: { inputTokens: 1, outputTokens: 1 },
      durationMs: 10,
    })).toMatchObject({ content: "ok" });
    expect(ThinkingCompletedDataSchema.parse({ content: "thought", step: 0 })).toEqual({
      content: "thought",
      step: 0,
    });
  });

  it("parses correlated attempt phase, token budget, outcome, and thinking metadata", () => {
    expect(LlmRequestDataSchema.parse({
      step: 2,
      attemptId: "attempt-1",
      phase: "repair",
      model: "gemini-2.5-flash",
      tokenBudget: { requestedMaxTokens: 512, effectiveMaxTokens: 384 },
      params: { thinkingBudget: 256 },
    })).toMatchObject({ attemptId: "attempt-1", phase: "repair" });

    expect(LlmResponseDataSchema.parse({
      attemptId: "attempt-1",
      phase: "repair",
      outcome: "incomplete",
      error: "",
      content: "partial",
      finishReason: "length",
      usage: { inputTokens: 12, outputTokens: 384 },
      durationMs: 50,
    })).toMatchObject({ attemptId: "attempt-1", outcome: "incomplete" });

    expect(ThinkingCompletedDataSchema.parse({
      content: "short summary",
      step: 2,
      attemptId: "think-1",
      phase: "thinking",
      source: "sdk-prepass",
      outcome: "completed",
      durationMs: 7,
    })).toMatchObject({ attemptId: "think-1", phase: "thinking" });
  });
});
