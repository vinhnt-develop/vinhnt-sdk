import { describe, expect, it } from "vitest";
import { ModelCaller } from "../src/model-caller.js";
import type { KnownRunEvent, ModelProvider, ModelRequest, ModelStreamEvent, RequestContext, RunId } from "@vinhnt-sdk/schema";

const runId = "run_thinking" as RunId;
const ctx: RequestContext = {
  requestId: "req_thinking" as RequestContext["requestId"],
  traceId: "trace_thinking" as RequestContext["traceId"],
  actorId: "test",
  tenantId: "default",
};

class CapturingStreamProvider implements ModelProvider {
  readonly provider = "capture";
  readonly model = "capture-model" as ModelProvider["model"];
  readonly contextLimit = 16_384;
  readonly capabilities = {
    streaming: true,
    toolCalling: true,
    imageInput: false,
    thinking: false,
    structuredOutput: false,
  };
  request: ModelRequest | undefined;

  constructor(private readonly finishReason = "stop") {}

  async generate() {
    return { content: "unused", provider: this.provider };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelStreamEvent> {
    this.request = request;
    yield { type: "text", content: "bounded thinking" };
    yield { type: "finish", reason: this.finishReason };
    yield { type: "done" };
  }
}

describe("ModelCaller thinking pass telemetry", () => {
  it("bounds streaming thinking and records its effective prompt and outcome", async () => {
    const model = new CapturingStreamProvider();
    const events: Array<Omit<KnownRunEvent, "sequence">> = [];
    const caller = new ModelCaller({
      defaultModel: model,
      modelRegistry: undefined,
      maxTokens: 2048,
      thinkingBudget: 48,
      thinkingPrompt: "Analyze the task briefly.",
      pluginManager: undefined,
      logger: undefined,
      emitEvent: async (event) => { events.push(event as Omit<KnownRunEvent, "sequence">); },
      modelForRun: () => model,
      setModelForRun: () => {},
      getAvailableTools: () => [],
    });

    await caller.doThinkingStep(
      [{ role: "user", content: "Create a file" }],
      2,
      runId,
      ctx,
      new AbortController().signal,
    );

    expect(model.request?.maxTokens).toBe(48);
    expect(model.request?.tools).toEqual([]);
    const request = events.find((event): event is Extract<KnownRunEvent, { type: "llm.request" }> => event.type === "llm.request");
    expect(request?.data).toMatchObject({
      step: 2,
      phase: "thinking",
      tokenBudget: { requestedMaxTokens: 48, effectiveMaxTokens: 48 },
      params: { maxTokens: 48 },
      messages: [
        { role: "user", content: "Create a file" },
        { role: "system", content: "Analyze the task briefly." },
      ],
      tools: [],
    });
    const completed = events.find((event) => event.type === "thinking.completed");
    expect(completed?.data).toMatchObject({
      content: "bounded thinking",
      step: 2,
      outcome: "completed",
      finishReason: "stop",
    });
    expect((completed?.data as { attemptId?: string }).attemptId).toBe(
      (request?.data as { attemptId?: string }).attemptId,
    );
  });

  it("records a provider-filtered response as failed instead of completed", async () => {
    const model = new CapturingStreamProvider("content_filter");
    const events: Array<Omit<KnownRunEvent, "sequence">> = [];
    const caller = new ModelCaller({
      defaultModel: model,
      modelRegistry: undefined,
      maxTokens: 2048,
      thinkingBudget: 48,
      thinkingPrompt: "Analyze the task briefly.",
      pluginManager: undefined,
      logger: undefined,
      emitEvent: async (event) => { events.push(event as Omit<KnownRunEvent, "sequence">); },
      modelForRun: () => model,
      setModelForRun: () => {},
      getAvailableTools: () => [],
    });

    await caller.doThinkingStep(
      [{ role: "user", content: "Create a file" }],
      2,
      runId,
      ctx,
      new AbortController().signal,
    );

    const completed = events.find((event) => event.type === "thinking.completed");
    expect(completed?.data).toMatchObject({
      outcome: "failed",
      finishReason: "content_filter",
    });
  });

  it("omits prompt and tool contents from thinking request events when snapshot capture is disabled", async () => {
    const model = new CapturingStreamProvider();
    const events: Array<Omit<KnownRunEvent, "sequence">> = [];
    const caller = new ModelCaller({
      defaultModel: model,
      modelRegistry: undefined,
      maxTokens: 2048,
      thinkingBudget: 48,
      thinkingPrompt: "Analyze the task briefly.",
      captureRequestSnapshot: false,
      pluginManager: undefined,
      logger: undefined,
      emitEvent: async (event) => { events.push(event as Omit<KnownRunEvent, "sequence">); },
      modelForRun: () => model,
      setModelForRun: () => {},
      getAvailableTools: () => [],
    });

    await caller.doThinkingStep(
      [{ role: "user", content: "private user prompt" }],
      1,
      runId,
      ctx,
      new AbortController().signal,
    );

    const request = events.find((event): event is Extract<KnownRunEvent, { type: "llm.request" }> => event.type === "llm.request");
    expect(request?.data).toMatchObject({
      phase: "thinking",
      prompt: {
        systemPromptLength: "Analyze the task briefly.".length,
        messageCount: 2,
        toolCount: 0,
      },
    });
    expect(request?.data.messages).toBeUndefined();
    expect(request?.data.prompt?.systemPrompt).toBeUndefined();
    expect(request?.data.tools).toBeUndefined();
  });
});
