import { describe, expect, it } from "vitest";
import type { RequestContext, RequestId, RunId, TraceId } from "@vinhnt-sdk/schema";
import type { ChatMessage, ModelProvider, ModelRequest, ModelResponse } from "../src/model.js";
import { runLoop } from "../src/kernel/run-loop.js";
import type { RunLoopDeps, RunLoopInput } from "../src/kernel/run-loop.js";
import { ModelCaller } from "@vinhnt-sdk/llm";
import { PermissionGate, StepExecutor, CircuitBreaker, RunStateMachine } from "@vinhnt-sdk/step-executor";
import { ToolSaga } from "@vinhnt-sdk/tools";
import { FakeRunEventStore } from "../src/fakes/fake-store.js";
import { FakeModelProvider } from "../src/fakes/fake-model.js";
import { FakeTool } from "../src/fakes/fake-tool.js";
import { FakeApprovalStore } from "../src/fakes/fake-approval-store.js";

const testCtx: RequestContext = {
  requestId: "req_claim" as RequestId,
  traceId: "trace_claim" as TraceId,
  actorId: "test",
  tenantId: "default",
};

class CapturingModel extends FakeModelProvider {
  readonly seen: ChatMessage[][] = [];
  readonly requests: ModelRequest[] = [];
  constructor(responses: ConstructorParameters<typeof FakeModelProvider>[0]) {
    super(responses);
  }
  override async generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    this.seen.push([...request.messages]);
    this.requests.push(request);
    return super.generate(request, signal);
  }
}

function makeDeps(model: ModelProvider, tools: FakeTool[] = []): RunLoopDeps {
  const store = new FakeRunEventStore();
  const saga = new ToolSaga();
  const stateMachine = new RunStateMachine();
  const approvalStore = new FakeApprovalStore();
  approvalStore.autoReply = "once";
  const permissionGate = new PermissionGate({
    store,
    pluginManager: undefined,
    approvalStore,
    autoApprovalEnabled: true,
  });
  const modelCaller = new ModelCaller({
    defaultModel: model,
    modelRegistry: undefined,
    maxTokens: 4096,
    thinkingBudget: 0,
    thinkingPrompt: "",
    pluginManager: undefined,
    logger: undefined,
    emitEvent: async () => {},
    modelForRun: (runId) => stateMachine.getModelForRun(runId),
    setModelForRun: (runId, m) => stateMachine.setModelForRun(runId, m),
    getAvailableTools: () => [],
  });
  const stepExecutor = new StepExecutor({
    store: { emitEvent: async () => {} },
    addSessionMessage: async () => {},
    pluginManager: undefined,
    permissionGate,
    modelCaller,
    maxToolCallsPerStep: 20,
    maxSelfCorrectAttempts: 2,
    selfCorrectOnFailure: false,
    currentAgent: undefined,
    saga,
    doomLoopThreshold: 5,
    findTool: (name) => tools.find((t) => t.id === name),
    hasTool: (name) => tools.some((t) => t.id === name),
  });
  return {
    modelCaller,
    permissionGate,
    stepExecutor,
    saga,
    store,
    circuitBreaker: new CircuitBreaker(),
    stateMachine,
    addSessionMessage: async () => {},
    maxSteps: 5,
    maxTokens: 4096,
    thinkingBudget: 0,
    stepTimeout: 60_000,
  } as RunLoopDeps;
}

function makeInput(overrides: Partial<RunLoopInput> = {}): RunLoopInput {
  return {
    prompt: "create the file",
    runId: "run_claim_1" as RunId,
    ctx: testCtx,
    runAbort: new AbortController(),
    runModel: new FakeModelProvider([{ content: "Done." }]),
    addSessionMessage: async () => {},
    emitEvent: async () => {},
    setState: () => {},
    emitCompleted: async () => {},
    emitFail: async () => {},
    ...overrides,
  };
}

const PROSE_FILE_CLAIM =
  "I have created a new file called `app.ts` with the following content:\n\n" +
  "```typescript\n" +
  "export function main(): void {\n" +
  "  console.log('hello');\n" +
  "}\n".repeat(20) +
  "```\n\n" +
  "The file is ready to use.";

describe("P0'-1 claim-vs-action repair", () => {
  it("repairs when finish_reason=stop claims file write with zero tool calls", async () => {
    const model = new CapturingModel([
      { content: PROSE_FILE_CLAIM, finishReason: "stop" },
      { content: "", finishReason: "tool-calls", toolCalls: [{ id: "c1", name: "write_file", args: { path: "app.ts", content: "x" } }] },
    ]);
    const writeTool = new FakeTool("write_file", undefined, undefined, "write");
    const deps = makeDeps(model, [writeTool]);

    await runLoop(deps, makeInput({ runModel: model }));

    // Second model call must include a repair prompt
    expect(model.seen.length).toBeGreaterThanOrEqual(2);
    const repairTurn = model.seen[1]!;
    const repairText = repairTurn.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    expect(repairText).toMatch(/write_file|did not call/i);
  });

  it.each([
    "Tôi sẽ ghi nội dung vào file index.html.",
    "Tôi đang tiến hành tạo file index.html cho bạn.",
    "I will create the index.html file for you.",
    "I'm going to write the file now.",
  ])("repairs a future/progress file-action statement without a tool call: %s", async (content) => {
    const model = new CapturingModel([
      { content, finishReason: "stop" },
      { content: "I need to use the file tool.", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    expect(model.seen).toHaveLength(2);
    const repairText = model.seen[1]!
      .map((message) => typeof message.content === "string" ? message.content : "")
      .join("\n");
    expect(repairText).toMatch(/did not call write_file/i);
  });

  it("repairs the observed read-then-future-write narration when the file is referenced first", async () => {
    const model = new CapturingModel([
      {
        content: "Được rồi, tôi đã đọc file `index.html`. Bây giờ tôi sẽ ghi nội dung wireframe bố cục shadcn vào đó.",
        finishReason: "stop",
      },
      {
        content: "",
        finishReason: "tool-calls",
        toolCalls: [{ id: "write-1", name: "write_file", args: { path: "index.html", content: "wireframe" } }],
      },
      { content: "Đã ghi xong file index.html.", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    const result = await runLoop(deps, makeInput({ runModel: model }));

    expect(result.status).toBe("succeeded");
    expect(model.seen).toHaveLength(3);
    expect(model.requests[1]?.toolChoice).toBe("required");
  });

  it("does not repair generic file explanations without a direct file-action promise", async () => {
    const model = new CapturingModel([
      { content: "File này liên quan đến cấu hình. Bây giờ tôi sẽ giải thích cách ghi dữ liệu vào tệp đó.", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    expect(model.seen).toHaveLength(1);
  });

  it("fails truthfully when the model keeps promising a file action after bounded repair", async () => {
    const promise = "Tôi sẽ ghi nội dung vào file index.html.";
    const model = new CapturingModel([
      { content: promise, finishReason: "stop" },
      { content: promise, finishReason: "stop" },
      { content: promise, finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    const result = await runLoop(deps, makeInput({ runModel: model }));

    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/promised a file action but made no successful file-tool call/i);
    expect(model.seen).toHaveLength(3);
  });

  it("does NOT repair when finish_reason=tool_calls (handled by toolCallRepair path)", async () => {
    const model = new CapturingModel([
      { content: PROSE_FILE_CLAIM, finishReason: "tool-calls" },
      { content: "recovered" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    const repairText = model.seen
      .flat()
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n");
    expect(repairText).toMatch(/finish_reason=tool_calls but no tool calls/);
  });

  it("completes without repair when content is a plain short answer", async () => {
    const model = new CapturingModel([
      { content: "42 is the answer.", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    // Only one model call — no claim repair injected
    expect(model.seen).toHaveLength(1);
    const allText = model.seen.flat().map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    expect(allText).not.toMatch(/did not call write_file/i);
  });

  it("completes without repair when model already called tools", async () => {
    const model = new CapturingModel([
      {
        content: "",
        finishReason: "tool-calls",
        toolCalls: [{ id: "c1", name: "write_file", args: { path: "a.ts", content: "x" } }],
      },
      { content: "File written.", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    const result = await runLoop(deps, makeInput({ runModel: model }));
    expect(result.status).toBe("succeeded");
  });
});

describe("E4 Vietnamese claim-repair regex", () => {
  const repairSeen = async (content: string): Promise<number> => {
    const model = new CapturingModel([
      { content, provider: "test", finishReason: "stop" },
      { content: "recovered", provider: "test", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);
    await runLoop(deps, makeInput({ runModel: model }));
    const allText = model.seen
      .flat()
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n");
    return allText.match(/did not call write_file/i) ? model.seen.length : 1;
  };

  it("TC01_repairs_first_person_claim_with_da (Tôi đã tạo file index.html)", async () => {
    const seen = await repairSeen("Tôi đã tạo file index.html rồi.");
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  it("TC02_repairs_da_verb_object_gap (Đã tạo xong file báo cáo.html)", async () => {
    const seen = await repairSeen("Đã tạo xong file báo cáo.html.");
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  it("TC03_repairs_file_first_passive (File đã được ghi thành công.)", async () => {
    const seen = await repairSeen("File đã được ghi thành công.");
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  it("TC04_repairs_no_diacritics_claim (Da tao file index.html)", async () => {
    const seen = await repairSeen("Da tao file index.html roi.");
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  it("TC05_repairs_first_person_without_da (Mình tạo file config.json mới)", async () => {
    const seen = await repairSeen("Mình tạo file config.json mới.");
    expect(seen).toBeGreaterThanOrEqual(2);
  });

  it("TC06_NO_repair_for_request_question (Bạn có thể tạo file được không?)", async () => {
    const seen = await repairSeen("Bạn có thể tạo file được không?");
    expect(seen).toBe(1);
  });

  it("TC07_finish_reason_tool_calls_still_suppressed_for_vn_claim", async () => {
    const model = new CapturingModel([
      { content: "Tôi đã tạo file index.html rồi.", provider: "test", finishReason: "tool-calls" },
      { content: "recovered", provider: "test" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);
    await runLoop(deps, makeInput({ runModel: model }));
    const allText = model.seen
      .flat()
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n");
    // Claim path must NOT fire — the tool-call repair path handles this case.
    expect(allText).not.toMatch(/did not call write_file/i);
    expect(allText).toMatch(/finish_reason=tool_calls but no tool calls/);
  });
});

describe("P0'-7 safety finish_reason suppress", () => {
  it("drops tool calls when finish_reason=length", async () => {
    const model = new CapturingModel([
      {
        content: "partial",
        finishReason: "length",
        toolCalls: [{ id: "c1", name: "write_file", args: { path: "a.ts", content: "x" } }],
      },
      { content: "ok", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    const allText = model.seen.flat().map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    expect(allText).toMatch(/finish_reason=length/);
    // tools never executed — no write happened via FakeTool
  });

  it("drops tool calls when finish_reason=content_filter", async () => {
    const model = new CapturingModel([
      {
        content: "blocked",
        finishReason: "content_filter",
        toolCalls: [{ id: "c1", name: "write_file", args: { path: "a.ts", content: "x" } }],
      },
      { content: "ok", finishReason: "stop" },
    ]);
    const deps = makeDeps(model, [new FakeTool("write_file", undefined, undefined, "write")]);

    await runLoop(deps, makeInput({ runModel: model }));

    const allText = model.seen.flat().map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    expect(allText).toMatch(/content_filter|content-filter/);
  });

  it("executes tools normally on finish_reason=stop with toolCalls", async () => {
    const model = new CapturingModel([
      {
        content: "",
        finishReason: "stop",
        toolCalls: [{ id: "c1", name: "write_file", args: { path: "a.ts", content: "x" } }],
      },
      { content: "done", finishReason: "stop" },
    ]);
    const tool = new FakeTool("write_file", undefined, undefined, "write");
    const deps = makeDeps(model, [tool]);

    await runLoop(deps, makeInput({ runModel: model }));

    const allText = model.seen.flat().map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
    expect(allText).not.toMatch(/Tool calls were dropped/);
  });
});
