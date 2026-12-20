import { describe, expect, it } from "vitest";
import { ModelCaller } from "../src/model-caller.js";
import type { KnownRunEvent, ModelProvider, RequestContext, RunId } from "@vinhnt-sdk/schema";

const ctx: RequestContext = {
  requestId: "req_snapshot" as RequestContext["requestId"],
  traceId: "trace_snapshot" as RequestContext["traceId"],
  actorId: "test",
  tenantId: "default",
};

function createProvider(): ModelProvider {
  return {
    provider: "test",
    model: "snapshot-model" as ModelProvider["model"],
    contextLimit: 16_384,
    capabilities: { streaming: false, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
    async generate() { return { content: "ok", provider: "test", finishReason: "stop" }; },
  };
}

describe("ModelCaller request snapshot policy", () => {
  it("keeps the full request snapshot by default for compatibility", async () => {
    const model = createProvider();
    const events: Array<Omit<KnownRunEvent, "sequence">> = [];
    const caller = new ModelCaller({
      defaultModel: model,
      modelRegistry: undefined,
      maxTokens: 128,
      thinkingBudget: 0,
      thinkingPrompt: "",
      pluginManager: undefined,
      logger: undefined,
      emitEvent: async (event) => { events.push(event as Omit<KnownRunEvent, "sequence">); },
      modelForRun: () => model,
      setModelForRun: () => {},
      getAvailableTools: () => [{
        id: "read_file",
        name: "read_file",
        description: "Read a file",
        risk: "read",
        inputSchema: { type: "object", properties: { path: { type: "string" } } },
        async execute() { return "file contents"; },
      }],
    });

    await caller.callModelStream(
      [
        { role: "system", content: "private system prompt" },
        { role: "user", content: "private user prompt" },
      ],
      1,
      "run_snapshot" as RunId,
      ctx,
      new AbortController().signal,
    );

    const request = events.find((event): event is Extract<KnownRunEvent, { type: "llm.request" }> => event.type === "llm.request");
    expect(request?.data).toMatchObject({
      prompt: { systemPrompt: "private system prompt", messageCount: 2, toolCount: 1 },
      messages: [{ role: "system", content: "private system prompt" }, { role: "user", content: "private user prompt" }],
      tools: [{ name: "read_file", description: "Read a file" }],
    });
  });

  it("preserves request metadata but omits prompt and tool contents when disabled", async () => {
    const model = createProvider();
    const events: Array<Omit<KnownRunEvent, "sequence">> = [];
    const caller = new ModelCaller({
      defaultModel: model,
      modelRegistry: undefined,
      maxTokens: 128,
      thinkingBudget: 0,
      thinkingPrompt: "",
      captureRequestSnapshot: false,
      pluginManager: undefined,
      logger: undefined,
      emitEvent: async (event) => { events.push(event as Omit<KnownRunEvent, "sequence">); },
      modelForRun: () => model,
      setModelForRun: () => {},
      getAvailableTools: () => [{
        id: "read_file",
        name: "read_file",
        description: "Read a file",
        risk: "read",
        inputSchema: { type: "object", properties: { path: { type: "string" } } },
        async execute() { return "file contents"; },
      }],
    });

    await caller.callModelStream(
      [
        { role: "system", content: "private system prompt" },
        { role: "user", content: "private user prompt" },
      ],
      1,
      "run_snapshot" as RunId,
      ctx,
      new AbortController().signal,
    );

    const request = events.find((event): event is Extract<KnownRunEvent, { type: "llm.request" }> => event.type === "llm.request");
    expect(request?.data).toMatchObject({
      prompt: { systemPromptLength: "private system prompt".length, messageCount: 2, toolCount: 1 },
      params: { maxTokens: expect.any(Number) },
    });
    expect(request?.data.messages).toBeUndefined();
    expect(request?.data.tools).toBeUndefined();
    expect(request?.data.prompt?.systemPrompt).toBeUndefined();
  });
});
