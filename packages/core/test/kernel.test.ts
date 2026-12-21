import { describe, expect, it, vi } from "vitest";
import { AgentKernel } from "../src/kernel/kernel.js";
import { InMemoryEventBus } from "@vinhnt-sdk/event";
import { buildAgentIdentity } from "../src/kernel/kernel-session.js";
import { DefaultPluginManager } from "../src/plugin/manager.js";
import type { ConversationCompactor } from "@vinhnt-sdk/session";
import type { ChatMessage, ModelRequest } from "../src/model.js";
import { InMemoryModelRegistry } from "../src/model.js";
import type { SessionStore } from "@vinhnt-sdk/session";
import type { Plugin, PluginHooks } from "../src/plugin.js";
import type { ToolDefinition } from "@vinhnt-sdk/tools";
import { createQuestionTool, InMemoryQuestionStore, createElicitTool, InMemoryElicitationStore, createSubmitPlanTool, InMemoryPlanApprovalStore } from "@vinhnt-sdk/tools";
import { FakeModelProvider } from "../src/fakes/fake-model.js";
import { FakeRunEventStore } from "../src/fakes/fake-store.js";
import { FakeTool } from "../src/fakes/fake-tool.js";
import { FakeAgentRegistry } from "../src/fakes/fake-agent-registry.js";
import { FakeApprovalStore } from "../src/fakes/fake-approval-store.js";
import type { AgentId, AgentConfig, ModelProvider, ModelResponse, ModelStreamEvent } from "@vinhnt-sdk/core";
import type { RunEvent, KnownRunEvent, TokenStreamedData, ThinkingCompletedData, ToolSelfCorrectingData, RequestId, RunId, TraceId, ModelId } from "@vinhnt-sdk/schema";
import type { CircuitBreakerOptions } from "@vinhnt-sdk/step-executor";

const testCtx = {
  requestId: "test-req-1" as RequestId,
  traceId: "test-trace-1" as TraceId,
  actorId: "test-actor-1",
  tenantId: "test-tenant-1",
} as const;

function findEvent<T extends KnownRunEvent["type"]>(events: readonly RunEvent[], type: T): Extract<KnownRunEvent, { type: T }> | undefined {
  return events.find((e) => e.type === type) as Extract<KnownRunEvent, { type: T }> | undefined;
}

async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe("AgentKernel", () => {
  it("TC00: run-loop budgets from provider usage, not local countTokens (RV-42)", async () => {
    class UsageModel extends FakeModelProvider {
      override async *stream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<ModelStreamEvent> {
        for await (const e of super.stream(request, signal)) yield e;
        yield { type: "usage", inputTokens: 7, outputTokens: 3 };
      }
    }
    const model = new UsageModel([{ content: "Hello!" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Hello!", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    const data = completed?.data as { inputTokens?: number; outputTokens?: number };
    expect(data.inputTokens).toBe(7);
    expect(data.outputTokens).toBe(3);
    const counted = events.filter((e) => e.type === "token.counted");
    expect(counted).toHaveLength(1);
  });

  it("TC01: complete run with text response — no tool call", async () => {
    const model = new FakeModelProvider([
      { content: "Hello! I am an AI assistant." },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Hello!", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const types = events.map((e) => e.type);

    expect(types).toEqual([
      "run.started",
      "turn.started",
      "step.started",
      "llm.request",
      "token.counted",
      "model.cost",
      "llm.response",
      "step.completed",
      "turn.end",
      "run.completed",
    ]);

    const started = findEvent(events, "run.started");
    expect(started?.data.prompt).toBe("Hello!");

    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
    expect(completed?.data.output).toBe("Hello! I am an AI assistant.");
    expect(completed?.data.totalSteps).toBe(1);
  });

  it("TC02: tool call success — LLM calls 1 tool, gets result, responds", async () => {
    const readFile = new FakeTool("read_file", async (input) => {
      const { path } = input as { path: string };
      return `Content of ${path}: Hello World!`;
    });

    const model = new FakeModelProvider([
      {
        content: "Let me read the file for you.",
        toolCalls: [{ id: "call-1", name: "read_file", args: { path: "test.txt" } }],
      },
      {
        content: "File test.txt has content: Hello World!",
      },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 5 });

    const handle = kernel.run("Read test.txt", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const types = events.map((e) => e.type);

    expect(types).toContain("tool.invoked");
    expect(types).toContain("tool.completed");
    expect(types.filter((t) => t === "step.completed").length).toBe(2);

    const invoked = findEvent(events, "tool.invoked");
    expect(invoked?.data.toolName).toBe("read_file");
    expect(invoked?.data.input).toEqual({ path: "test.txt" });

    const toolDone = findEvent(events, "tool.completed");
    expect(toolDone?.data.output).toContain("Hello World!");

    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
    expect(completed?.data.totalSteps).toBe(2);
  });

  it("TC03: multiple tool calls in one step", async () => {
    const readA = new FakeTool("read_a", async () => "Result A");
    const readB = new FakeTool("read_b", async () => "Result B");

    const model = new FakeModelProvider([
      {
        content: "I will read both files.",
        toolCalls: [
          { id: "call-1", name: "read_a", args: {} },
          { id: "call-2", name: "read_b", args: {} },
        ],
      },
      { content: "Done reading: Result A and Result B" },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [readA, readB], maxSteps: 5 });

    const handle = kernel.run("Read everything", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const invoked = events.filter((e) => e.type === "tool.invoked");
    const completed = events.filter((e) => e.type === "tool.completed");

    expect(invoked.length).toBe(2);
    expect(completed.length).toBe(2);
    expect(invoked[0]!.data).toMatchObject({ toolName: "read_a" });
    expect(invoked[1]!.data).toMatchObject({ toolName: "read_b" });
  });

  it("TC04: maxSteps exceeded — agent loop stops with status failed", async () => {
    const loopTool = new FakeTool("loop_tool", async () => "Keep calling me!");
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "call-1", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "call-2", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "call-3", name: "loop_tool", args: {} }] },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [loopTool], maxSteps: 2 });

    const handle = kernel.run("Start loop", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const stepStarts = events.filter((e) => e.type === "step.started");
    expect(stepStarts.length).toBe(2);

    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("failed");
    expect(completed?.data.totalSteps).toBe(2);
  });

  it("TC04c: per-run saga — compensation registered on a tool fires when the run fails (rollbackAll)", async () => {
    const compensated = vi.fn(async () => {});
    const loopTool = new FakeTool("loop_tool", async (_input, ctx) => {
      ctx.setCompensation(async () => { await compensated(); });
      return "Keep calling me!";
    });
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "call-1", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "call-2", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "call-3", name: "loop_tool", args: {} }] },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [loopTool], maxSteps: 2 });

    const handle = kernel.run("Start loop", testCtx);
    await handle.completed;

    // The compensation recoded on the per-run saga must fire when the run fails.
    await vi.waitFor(() => expect(compensated).toHaveBeenCalled());

    // The instance (default) saga never holds per-run entries, so nothing leaked.
    expect(kernel.getSaga().getEntries()).toEqual([]);
  });

  it("TC04d: streamRun yields that run's events and terminates on completion", async () => {
    const model = new FakeModelProvider([{ content: "Hello streamed world!" }]);
    const store = new FakeRunEventStore();
    const bus = new InMemoryEventBus();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, eventBus: bus });

    const handle = kernel.streamRun("Hi", testCtx);
    const types: string[] = [];
    for await (const event of handle.events) {
      types.push(event.type);
      if (event.type === "run.completed") break;
    }

    expect(types).toContain("run.started");
    expect(types).toContain("step.started");
    expect(types.at(-1)).toBe("run.completed");
    expect(types.filter((t) => t === "run.completed").length).toBe(1);
  });

  it("TC04d2: saves a final snapshot with status complete before completing (RV-33)", async () => {
    const model = new FakeModelProvider([{ content: "Finished" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Hello", testCtx);
    await handle.completed;

    const snapshot = await store.getSnapshot(handle.runId);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.state.step).toBeGreaterThanOrEqual(1);
    expect(snapshot?.state.status).toBe("succeeded");
    expect(snapshot?.state.finalOutput).toBe("Finished");
  });

  it("TC04d3: resumeRun rebuilds a run from durable storage and continues (RV-34)", async () => {
    const model = new FakeModelProvider([{ content: "First answer" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Initial prompt", testCtx, "resume-sess-1");
    await handle.completed;

    // Original run emitted exactly one run.started and reached terminal state.
    const eventsBefore = await store.list(handle.runId);
    expect(eventsBefore.filter((e) => e.type === "run.started").length).toBe(1);
    expect(eventsBefore.some((e) => e.type === "run.completed")).toBe(true);

    const snapshotBefore = await store.getSnapshot(handle.runId);
    expect(snapshotBefore?.state.status).toBe("succeeded");

    // Simulate a process restart: a brand-new kernel over the same store.
    const resumedModel = new FakeModelProvider([{ content: "Continued answer" }]);
    const resumedKernel = new AgentKernel({ model: resumedModel, store, tools: [], maxSteps: 10 });

    // A run that already completed is terminal — not reported as active.
    const active = await resumedKernel.getActiveSessionIds();
    expect(active).toEqual([]);

    const resumedHandle = await resumedKernel.resumeRun(handle.runId, "Continue from here", testCtx);
    await resumedHandle.completed;

    const eventsAfter = await store.list(handle.runId);
    // Resume must NOT double-emit run.started or re-run the initial prompt.
    expect(eventsAfter.filter((e) => e.type === "run.started").length).toBe(1);
    expect(eventsAfter.filter((e) => e.type === "run.completed").length).toBe(2);

    const finalSnapshot = await store.getSnapshot(handle.runId);
    expect(finalSnapshot?.state.status).toBe("succeeded");
    expect(finalSnapshot?.state.finalOutput).toBe("Continued answer");
    expect(Number(finalSnapshot?.state.step ?? 0)).toBeGreaterThan(Number(snapshotBefore?.state.step ?? 0));
    expect(finalSnapshot?.state.sessionId).toBe("resume-sess-1");
  });

  it("TC04e: streamRun isolates concurrent runs — only events for its own runId", async () => {
    const modelA = new FakeModelProvider([{ content: "A done" }]);
    const modelB = new FakeModelProvider([{ content: "B done" }]);
    const store = new FakeRunEventStore();
    const bus = new InMemoryEventBus();
    const kernelA = new AgentKernel({ model: modelA, store, tools: [], maxSteps: 10, eventBus: bus });
    const kernelB = new AgentKernel({ model: modelB, store, tools: [], maxSteps: 10, eventBus: bus });

    const handleA = kernelA.streamRun("Run A", testCtx);
    const handleB = kernelB.streamRun("Run B", testCtx);

    const typesA: string[] = [];
    const typesB: string[] = [];
    for await (const event of handleA.events) {
      typesA.push(event.type);
      if (event.type === "run.completed") break;
    }
    for await (const event of handleB.events) {
      typesB.push(event.type);
      if (event.type === "run.completed") break;
    }

    expect(typesA).toContain("run.started");
    expect(typesA).toContain("run.completed");
    expect(typesB).toContain("run.started");
    expect(typesB).toContain("run.completed");
    // No cross-contamination: each stream sees exactly one run.completed.
    expect(typesA.filter((t) => t === "run.completed").length).toBe(1);
    expect(typesB.filter((t) => t === "run.completed").length).toBe(1);
  });

  it("TC04b: maxSteps graceful — model produces text summary on last step, status succeeded", async () => {
    const loopTool = new FakeTool("loop_tool", async () => "result");
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "call-1", name: "loop_tool", args: {} }] },
      { content: "Summary: I did X and Y.", toolCalls: [] },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [loopTool], maxSteps: 2 });

    const handle = kernel.run("do stuff", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
    expect(completed?.data.output).toBe("Summary: I did X and Y.");
    expect(completed?.data.totalSteps).toBe(2);
  });

  it("TC05: tool not found — records tool.failed event, run continues", async () => {
    const model = new FakeModelProvider([
      {
        content: "Call unknown tool",
        toolCalls: [{ id: "call-1", name: "nonexistent_tool", args: { data: 123 } }],
      },
      { content: "That tool doesn't exist, I'll try another way." },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 5 });

    const handle = kernel.run("Try tool", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const failed = findEvent(events, "tool.failed");
    expect(failed).toBeDefined();
    expect(failed?.data.toolName).toBe("nonexistent_tool");

    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
  });

  it("TC06: tool execute throws error — records tool.failed, run continues", async () => {
    const crashTool = new FakeTool("crash_tool", async () => {
      throw new Error("Unknown error!");
    });

    const model = new FakeModelProvider([
      {
        content: "Run tool with error",
        toolCalls: [{ id: "call-1", name: "crash_tool", args: {} }],
      },
      { content: "Tool had an error, I've handled it." },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [crashTool], maxSteps: 5 });

    const handle = kernel.run("Try running", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const failed = findEvent(events, "tool.failed");
    expect(failed).toBeDefined();
    expect(failed?.data.error).toBe("Unknown error!");

    const completedEvents = events.filter((e) => e.type === "tool.completed");
    expect(completedEvents.length).toBe(0);

    const runEnd = findEvent(events, "run.completed");
    expect(runEnd?.data.status).toBe("succeeded");
  });

  it("TC07: doom-loop — 3 identical tool calls detected and blocked", async () => {
    const echo = new FakeTool("echo", async (input) => input);
    const model = new FakeModelProvider([
      {
        content: "",
        toolCalls: [
          { id: "call-1", name: "echo", args: { msg: "hello" } },
          { id: "call-2", name: "echo", args: { msg: "hello" } },
          { id: "call-3", name: "echo", args: { msg: "hello" } },
          { id: "call-4", name: "echo", args: { msg: "hello" } },
        ],
      },
      { content: "Done" },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [echo], maxSteps: 5 });

    const handle = kernel.run("Test doom loop", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    // Should have: 2 successful + 1 doom-loop failed (4th call blocked)
    const invoked = events.filter((e) => e.type === "tool.invoked");
    const failed = events.filter((e) => e.type === "tool.failed");
    expect(invoked.length).toBe(3);
    expect(failed.length).toBe(1);
    expect(failed[0]!.data).toMatchObject({ toolName: "echo" });
    expect((failed[0]!.data as Record<string, unknown>).error as string).toMatch(/doom|identical|infinite/i);
  });

  it("TC09: stream — kernel emits token.streamed events (live-only) when model supports streaming", async () => {
    const model = new FakeModelProvider([
      { content: "Hello! I am AI." },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Hello!", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const tokenEvents = events.filter((e) => e.type === "token.streamed");

    // token.streamed events are live-only (persist: false), not in the store
    expect(tokenEvents.length).toBe(0);

    // But the output is still correct
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.output).toBe("Hello! I am AI.");
  });

  it("TC10: stream with tool calls — tool calls still work, token.streamed is live-only", async () => {
    const readFile = new FakeTool("read_file", async (input) => {
      return `Ná»™i dung: Hello World!`;
    });

    const model = new FakeModelProvider([
      {
        content: "Read file: ",
        toolCalls: [{ id: "call-1", name: "read_file", args: { path: "test.txt" } }],
      },
      { content: "Read done!" },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 5 });

    const handle = kernel.run("Read file", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const toolEvents = events.filter((e) => e.type === "tool.invoked");

    // token.streamed events are live-only, not persisted
    const tokenEvents = events.filter((e) => e.type === "token.streamed");
    expect(tokenEvents.length).toBe(0);

    expect(toolEvents.length).toBe(1);

    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
  });

  it("TC11: compactor called and emits context.compressed event", async () => {
    const echo = new FakeTool("echo", async (input) => input);
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "call-1", name: "echo", args: { msg: "first" } }] },
      { content: "Final answer" },
    ]);
    const store = new FakeRunEventStore();

    let compactCalled = false;
    const compactor: ConversationCompactor = {
      async compact(msgs: readonly ChatMessage[]) {
        compactCalled = true;
        return { messages: msgs, summary: { originalMessageCount: msgs.length, compressedMessageCount: msgs.length, summary: undefined } };
      },
    };

    // E5: declare a small context window so overflow detection triggers
    // compaction (contextLimit drives the threshold — maxTokens is output budget).
    Object.defineProperty(model, "contextLimit", { value: 400, configurable: true });

    const kernel = new AgentKernel({ model, store, tools: [echo], maxSteps: 5, maxTokens: 10, compactor });

    const handle = kernel.run("Hello! " + "x".repeat(2000), testCtx);
    await handle.completed;

    expect(compactCalled).toBe(true);
  });

  it("RV15: compaction persists a durable summary marker into SessionStore", async () => {
    const echo = new FakeTool("echo", async (input) => input);
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "call-1", name: "echo", args: { msg: "first" } }] },
      { content: "Final answer" },
    ]);
    const store = new FakeRunEventStore();

    const sessionMessages: Array<{ role: string; content: string }> = [];
    const sessionStore = {
      async createSession() { return { id: "sess-rv15", title: "t", createdAt: "", updatedAt: "", isActive: true }; },
      async getSession() { return null; },
      async listSessions() { return []; },
      async updateSession() {},
      async deleteSession() {},
      async addMessage(_sid: string, roleOrMsg: string | { role: string; content: string }, maybeContent?: string) {
        // kernel-session uses the options-object form (P1.2); legacy callers
        // may still pass positional args — accept both.
        const role = typeof roleOrMsg === "string" ? roleOrMsg : roleOrMsg.role;
        const content = typeof roleOrMsg === "string" ? (maybeContent ?? "") : roleOrMsg.content;
        sessionMessages.push({ role, content });
      },
      async forkSession() { return { id: "s-fork", title: "t", createdAt: "", updatedAt: "", isActive: true }; },
      async listMessages() { return sessionMessages.map((m, i) => ({ id: `msg-${i}`, sessionId: "sess-rv15", role: m.role, content: m.content, createdAt: new Date().toISOString() })); },
      async searchMessages() { return []; },
      async getSessionStats() { return { totalSessions: 0, totalCost: 0, totalInputTokens: 0, totalOutputTokens: 0, totalMessages: 0, sessionsByDate: [], costByModel: [] }; },
    } as unknown as SessionStore;

    const compactor: ConversationCompactor = {
      async compact(msgs: readonly ChatMessage[]) {
        return {
          messages: msgs.slice(0, 2),
          summary: { originalMessageCount: msgs.length, compressedMessageCount: 2, summary: "Compressed story so far." },
        };
      },
    };

    // E5: declare a small context window so overflow detection triggers
    // compaction (contextLimit drives the threshold — maxTokens is output budget).
    Object.defineProperty(model, "contextLimit", { value: 400, configurable: true });

    const kernel = new AgentKernel({
      model, store, tools: [echo], sessionStore,
      maxSteps: 5, maxTokens: 10, compactor,
    });

    const handle = kernel.run("Hello! " + "x".repeat(2000), testCtx, "sess-rv15");
    await handle.completed;

    // The durable marker for the compacted context was written to the store.
    const markers = sessionMessages.filter((m) => m.role === "system" && m.content.includes("Compressed story so far."));
    expect(markers.length).toBeGreaterThan(0);
    // No compaction-summary marker on sessions without a run.
    expect(sessionMessages.some((m) => m.role === "system" && m.content.includes("[vnt-compaction-summary]"))).toBe(true);
  });

  it("RV15: compaction marker survives restart via restoreRunFromStore", async () => {
    const { restoreRunFromStore } = await import("@vinhnt-sdk/session");
    const { COMPACTION_SUMMARY_PREFIX } = await import("@vinhnt-sdk/schema");
    const eventStore = new FakeRunEventStore();
    await eventStore.append({ id: "e1" as never, runId: "run-rv15" as RunId, sequence: 0, type: "run.started", occurredAt: new Date().toISOString(), traceId: "t" as TraceId, data: {} });
    await eventStore.saveSnapshot("run-rv15", { sessionId: "sess-rv15", step: 3 });

    const messages = [
      { id: "m1", sessionId: "sess-rv15", role: "user" as const, content: "old prompt", createdAt: new Date().toISOString() },
      { id: "m2", sessionId: "sess-rv15", role: "assistant" as const, content: "old reply", createdAt: new Date().toISOString() },
      { id: "m3", sessionId: "sess-rv15", role: "system" as const, content: `${COMPACTION_SUMMARY_PREFIX}Everything pre-compaction was replaced.`, createdAt: new Date().toISOString() },
      { id: "m4", sessionId: "sess-rv15", role: "assistant" as const, content: "fresh reply", createdAt: new Date().toISOString() },
    ];
    const sessionStore = {
      async listMessages() { return messages; },
    } as unknown as SessionStore;

    const restored = await restoreRunFromStore(eventStore, sessionStore, "run-rv15" as RunId);
    expect(restored).not.toBeNull();
    const reloaded = restored!.sessionState.messages;
    expect(reloaded).toHaveLength(2);
    expect(reloaded[0]!.content).toBe("Everything pre-compaction was replaced.");
    expect(reloaded[1]!.content).toBe("fresh reply");
  });

  it("TC12: thinking step — emits thinking.* events (content live-only) and injects thinking into context", async () => {
    const model = new FakeModelProvider([
      { content: "Let me analyze this request. The user wants a greeting." },
      { content: "Hello! Welcome!" },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({
      model, store, tools: [], maxSteps: 5,
      thinkingBudget: 500,
    });

    const handle = kernel.run("Say hi", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const started = events.filter((e) => e.type === "thinking.started");
    // thinking.content is live-only (persist: false), not persisted
    const content = events.filter((e) => e.type === "thinking.content");
    const completed = events.filter((e) => e.type === "thinking.completed");

    expect(started.length).toBeGreaterThanOrEqual(1);
    expect(content.length).toBe(0);
    expect(completed.length).toBeGreaterThanOrEqual(1);

    const ce = completed[0]! as unknown as RunEvent<ThinkingCompletedData>;
    expect(ce.data.content).toContain("Let me analyze");
    expect(ce.data.step).toBe(0);
  });

  it("TC13: thinking disabled (default) — does not emit thinking.* events", async () => {
    const model = new FakeModelProvider([{ content: "Hello!" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 5 });

    const handle = kernel.run("Say hi", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    expect(events.filter((e) => e.type.startsWith("thinking."))).toHaveLength(0);
  });

  it("TC14: self-correct on tool failure — tool fails â†’ model fixes â†’ retry succeeds", async () => {
    let callCount = 0;
    const failingTool = new FakeTool("flaky", async () => {
      callCount++;
      if (callCount === 1) throw new Error("Network timeout");
      return "ok on retry";
    });
    // model: first call says "use flaky", second (self-correct) says "try flaky again"
    const model = new FakeModelProvider([
      { content: "Let me call flaky", toolCalls: [{ id: "call-1", name: "flaky", args: {} }] },
      { content: "Let me retry flaky", toolCalls: [{ id: "call-2", name: "flaky", args: {} }] },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [failingTool], maxSteps: 5, selfCorrectOnFailure: true });

    const handle = kernel.run("Do something", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const selfCorrecting = events.filter((e) => e.type === "tool.self_correcting");
    expect(selfCorrecting.length).toBe(1);
    const sc = selfCorrecting[0]! as unknown as RunEvent<ToolSelfCorrectingData>;
    expect(sc.data.toolName).toBe("flaky");
    expect(sc.data.error).toContain("Network timeout");

    // tool should have been called twice (once fail, once retry)
    expect(callCount).toBe(2);
  });

  it("TC15: self-correct disabled (default) — does not emit tool.self_correcting", async () => {
    const failingTool = new FakeTool("flaky", async () => { throw new Error("fail"); });
    const model = new FakeModelProvider([
      { content: "use flaky", toolCalls: [{ id: "call-1", name: "flaky", args: {} }] },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [failingTool], maxSteps: 5 });

    const handle = kernel.run("Do something", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    expect(events.filter((e) => e.type === "tool.self_correcting")).toHaveLength(0);
  });

  it("TC08: abort() — cancel running run", async () => {
    const slowTool = new FakeTool("slow", async () => {
      await new Promise((r) => setTimeout(r, 5000));
      return "done";
    });
    const model = new FakeModelProvider([
      {
        content: "",
        toolCalls: [{ id: "call-1", name: "slow", args: {} }],
      },
    ]);

    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [slowTool], maxSteps: 5 });

    const handle = kernel.run("Test abort", testCtx);
    handle.abort();
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("failed");
    expect(completed?.data.error).toContain("cancelled");
  });

  // ---------------------------------------------------------------------------
  // Session tracking
  // ---------------------------------------------------------------------------
  it("TC16: session store receives model and tokens on successful run", async () => {
    const model = new FakeModelProvider([
      { content: "Hello session!" },
    ]);
    const store = new FakeRunEventStore();
    let updatedSession: { id: string; updates: Record<string, unknown> } | undefined;
    const sessionStore = {
      async addMessage() {},
      async updateSession(id: string, updates: Record<string, unknown>) {
        updatedSession = { id, updates };
      },
    } as unknown as SessionStore;

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, sessionStore });

    const handle = kernel.run("Test session", testCtx, "session-1");
    await handle.completed;

    expect(updatedSession).toBeDefined();
    expect(updatedSession!.id).toBe("session-1");
    expect(updatedSession!.updates).toHaveProperty("model", "fake-model");
    // tokens are accumulated from step 0: FakeModelProvider.countTokens uses Math.ceil(len/4)
    // prompt "Test session" = 12 chars â†’ 3 tokens input
    // response "Hello session!" = 14 chars â†’ 4 tokens output
    expect((updatedSession!.updates as Record<string, number>).inputTokens).toBeGreaterThan(0);
    expect((updatedSession!.updates as Record<string, number>).outputTokens).toBeGreaterThan(0);
  });

  it("TC17: session store not called when no sessionId provided", async () => {
    const model = new FakeModelProvider([
      { content: "Hello!" },
    ]);
    const store = new FakeRunEventStore();
    let called = false;
    const sessionStore = {
      async addMessage() {},
      async updateSession() { called = true; },
    } as unknown as SessionStore;

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, sessionStore });

    const handle = kernel.run("Test", testCtx);
    await handle.completed;

    expect(called).toBe(false);
  });

  it("TC18: session store receives model and tokens on failed run (cancelled)", async () => {
    const model = new FakeModelProvider([
      { content: "Hello!" },
    ]);
    const store = new FakeRunEventStore();
    let updatedSession: { id: string; updates: Record<string, unknown> } | undefined;
    const sessionStore = {
      async addMessage() {},
      async updateSession(id: string, updates: Record<string, unknown>) {
        updatedSession = { id, updates };
      },
    } as unknown as SessionStore;

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, sessionStore });
    const handle = kernel.run("Test", testCtx, "session-fail");
    handle.abort();
    await handle.completed;

    expect(updatedSession).toBeDefined();
    expect(updatedSession!.id).toBe("session-fail");
  });

  // ---------------------------------------------------------------------------
  // Agent integration
  // ---------------------------------------------------------------------------
  it("TC19: useAgent sets currentAgent and prepends systemPrompt to run", async () => {
    const model = new FakeModelProvider([
      { content: "I am a code assistant" },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const agentConfig: AgentConfig = {
      id: "code-agent" as AgentId,
      profile: { name: "Code Agent", description: "Writes code" },
      capabilities: { tools: ["read", "write"], streaming: true },
      systemPrompt: "You are a coding expert.",
    };
    await agentRegistry.register(agentConfig);

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
    await kernel.useAgent("code-agent" as AgentId);

    const handle = kernel.run("Write a function", testCtx);
    await handle.completed;

    // The model should have received the system prompt prepended
    const events = await store.list(handle.runId);
    const started = findEvent(events, "run.started");
    expect(started?.data.prompt).toContain("You are a coding expert.");
    expect(started?.data.prompt).toContain("Write a function");
  });

  it("TC20: useAgent throws when no agent registry configured", async () => {
    const model = new FakeModelProvider([{ content: "Hi" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    await expect(kernel.useAgent("nonexistent" as AgentId))
      .rejects.toThrow(/no agent registry/i);
  });

  it("TC21: useAgent throws when agent not found", async () => {
    const model = new FakeModelProvider([{ content: "Hi" }]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });

    await expect(kernel.useAgent("unknown-agent" as AgentId))
      .rejects.toThrow(/not found/i);
  });

  it("TC22: kernel without agent registry runs fine (no agent)", async () => {
    const model = new FakeModelProvider([{ content: "Hello!" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });

    const handle = kernel.run("Hi", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
  });

  it("TC23: session store failure does not crash the run", async () => {
    const model = new FakeModelProvider([{ content: "Hello!" }]);
    const store = new FakeRunEventStore();
    const sessionStore = {
      async addMessage() {},
      async updateSession() { throw new Error("DB unavailable"); },
    } as unknown as SessionStore;

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, sessionStore });

    const handle = kernel.run("Test", testCtx, "session-crash");
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("succeeded");
  });

  it("TC23b (RV-36): run.completed + session stats written atomically when store supports appendTransactional", async () => {
    const model = new FakeModelProvider([{ content: "Hello!" }]);
    const store = new AtomicAwareStore();
    let updatesFromTransactional: Record<string, unknown> | undefined;
    const sessionStore = {
      async addMessage() {},
      async updateSession(_id: string, updates: Record<string, unknown>) {
        // If the atomic path is taken, this is never called directly — the
        // update goes through appendTransactional instead.
        updatesFromTransactional = updates;
      },
    } as unknown as SessionStore;

    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, sessionStore });

    const handle = kernel.run("Test atomic", testCtx, "session-atomic");
    await handle.completed;

    // appendTransactional was invoked (atomic write path), NOT separate writes.
    expect(store.transactionalCalls).toBeGreaterThan(0);
    expect(store.lastTransactionalSessionId).toBe("session-atomic");
    expect(store.lastTransactionalUpdates).toHaveProperty("model", "fake-model");

    // The event landed in the store and the session got its terminal stats.
    const completed = findEvent(await store.list(handle.runId), "run.completed");
    expect(completed?.data.status).toBe("succeeded");
    // Direct updateSession must NOT have been used (it would double-write).
    expect(updatesFromTransactional).toBeUndefined();
  });

  it("TC24: spawnAgent creates a sub-agent registered in the registry", async () => {
    const model = new FakeModelProvider([{ content: "Hello!" }]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const parentAgent: AgentConfig = {
      id: "parent-agent" as AgentId,
      profile: { name: "Parent", description: "Parent agent" },
      capabilities: { streaming: true },
      permissions: { allowedTools: ["read"], maxSteps: 20 },
    };
    await agentRegistry.register(parentAgent);
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
    await kernel.useAgent("parent-agent" as AgentId);

    const child = await kernel.spawnAgent({
      profile: { name: "Child", description: "Child agent" },
      permissions: { maxSteps: 5 },
    });

    expect(child.profile.name).toBe("Child");
    expect(child.permissions?.maxSteps).toBe(5);
    expect(child.permissions?.allowedTools).toEqual(["read"]);

    const registered = await agentRegistry.get(child.id);
    expect(registered?.profile.name).toBe("Child");
  });

  it("TC25: spawnAgent throws without agent registry", async () => {
    const model = new FakeModelProvider([{ content: "x" }]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10 });
    await expect(kernel.spawnAgent({ profile: { name: "X", description: "Y" } }))
      .rejects.toThrow(/no agent registry/i);
  });

  it("TC26: tool permission check denies tools not in allowedTools", async () => {
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "tc1", name: "test_tool", args: {} }] },
      { content: "Done" },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const agent: AgentConfig = {
      id: "restricted" as AgentId,
      profile: { name: "Restricted", description: "Has limited tools" },
      capabilities: {},
      permissions: { allowedTools: ["allowed_tool"] },
    };
    await agentRegistry.register(agent);
    const testTool: ToolDefinition = {
      id: "test_tool", description: "Not in allowed list", risk: "read",
      async execute() { return "result"; },
    };
    const kernel = new AgentKernel({ model, store, tools: [testTool], maxSteps: 10, agentRegistry });
    await kernel.useAgent("restricted" as AgentId);

    const handle = kernel.run("Run test", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const toolFailed = findEvent(events, "tool.failed");
    expect(toolFailed).toBeTruthy();
    expect(toolFailed?.data.toolName).toBe("test_tool");
  });

  it("TC27: tool permission check denies tools in deniedTools", async () => {
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "tc1", name: "danger_tool", args: {} }] },
      { content: "Done" },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const agent: AgentConfig = {
      id: "safe" as AgentId,
      profile: { name: "Safe", description: "No dangerous tools" },
      capabilities: {},
      permissions: { deniedTools: ["danger_tool"] },
    };
    await agentRegistry.register(agent);
    const dangerTool: ToolDefinition = {
      id: "danger_tool", description: "Dangerous", risk: "destructive",
      async execute() { return "boom"; },
    };
    const kernel = new AgentKernel({ model, store, tools: [dangerTool], maxSteps: 10, agentRegistry });
    await kernel.useAgent("safe" as AgentId);

    const handle = kernel.run("Run test", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const toolFailed = findEvent(events, "tool.failed");
    expect(toolFailed).toBeTruthy();
    expect(toolFailed?.data.toolName).toBe("danger_tool");
  });

  it("TC28: agent without permissions allows low-risk tools", async () => {
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "tc1", name: "any_tool", args: {} }] },
      { content: "Done" },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const agent: AgentConfig = {
      id: "open" as AgentId,
      profile: { name: "Open", description: "No permissions" },
      capabilities: {},
    };
    await agentRegistry.register(agent);
    const anyTool: ToolDefinition = {
      id: "any_tool", description: "Any tool", risk: "read",
      async execute() { return "ok"; },
    };
    const kernel = new AgentKernel({ model, store, tools: [anyTool], maxSteps: 10, agentRegistry });
    await kernel.useAgent("open" as AgentId);

    const handle = kernel.run("Run test", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const toolCompleted = findEvent(events, "tool.completed");
    expect(toolCompleted).toBeTruthy();
  });

  it("TC29: maxSteps permission stops run early", async () => {
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "tc1", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "tc2", name: "loop_tool", args: {} }] },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const agent: AgentConfig = {
      id: "limited" as AgentId,
      profile: { name: "Limited", description: "Few steps" },
      capabilities: {},
      permissions: { maxSteps: 1 },
    };
    await agentRegistry.register(agent);
    const loopTool: ToolDefinition = {
      id: "loop_tool", description: "Loops", risk: "read",
      async execute() { return "looped"; },
    };
    const kernel = new AgentKernel({ model, store, tools: [loopTool], maxSteps: 10, agentRegistry });
    await kernel.useAgent("limited" as AgentId);

    const handle = kernel.run("Run test", testCtx);
    await handle.completed;

    const events = await store.list(handle.runId);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("failed");
    expect(completed?.data.error).toContain("max steps");
  });

  it("TC30: runAgent delegates to a sub-agent and returns output", async () => {
    const model = new FakeModelProvider([{ content: "Sub result" }]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const parent: AgentConfig = {
      id: "parent" as AgentId, profile: { name: "Parent", description: "" }, capabilities: {},
    };
    const child: AgentConfig = {
      id: "child" as AgentId, profile: { name: "Child", description: "" }, capabilities: {},
    };
    await agentRegistry.register(parent);
    await agentRegistry.register(child, parent.id);
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
    await kernel.useAgent("parent" as AgentId);

    const output = await kernel.runAgent("child" as AgentId, "Do something", testCtx);
    expect(output).toBe("Sub result");
    expect(kernel.getCurrentAgent()?.id).toBe("parent");
  });

  it("TC31: runAgent restores current agent after completion", async () => {
    const model = new FakeModelProvider([{ content: "Ok" }]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const parent: AgentConfig = {
      id: "p" as AgentId, profile: { name: "P", description: "" }, capabilities: {},
    };
    const child: AgentConfig = {
      id: "c" as AgentId, profile: { name: "C", description: "" }, capabilities: {},
    };
    await agentRegistry.register(parent);
    await agentRegistry.register(child, parent.id);
    const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
    await kernel.useAgent("p" as AgentId);

    await kernel.runAgent("c" as AgentId, "Work", testCtx);
    expect(kernel.getCurrentAgent()?.id).toBe("p");
  });

  it("TC31b (RV-20): parent abort propagates to a running sub-agent — no orphan", async () => {
    let childModelAborted = false;
    const blockingModel: ModelProvider = {
      provider: "test",
      model: "blocking" as ModelId,
      contextLimit: undefined,
      capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
      pricing: { input: 0, output: 0 },
      generate: async (_req, signal) => new Promise<ModelResponse>((resolve) => {
        if (signal?.aborted) { childModelAborted = true; resolve({ content: "aborted", provider: "test" }); return; }
        signal?.addEventListener("abort", () => {
          childModelAborted = true;
          resolve({ content: "aborted", provider: "test" });
        }, { once: true });
      }),
      countTokens: () => 0,
    };
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const parent: AgentConfig = {
      id: "p" as AgentId, profile: { name: "P", description: "" }, capabilities: {},
    };
    const child: AgentConfig = {
      id: "c" as AgentId, profile: { name: "C", description: "" }, capabilities: {},
    };
    await agentRegistry.register(parent);
    await agentRegistry.register(child, parent.id);
    const kernel = new AgentKernel({ model: blockingModel, store, tools: [], maxSteps: 10, agentRegistry });
    await kernel.useAgent("p" as AgentId);

    const parentAbort = new AbortController();
    const outputPromise = kernel.runAgent(
      "c" as AgentId, "Work", testCtx, undefined, undefined, parentAbort.signal,
    );
    // Give the child run time to start its (blocking) model call.
    await new Promise((r) => setTimeout(r, 20));
    parentAbort.abort();

    const output = await outputPromise;
    expect(childModelAborted).toBe(true);
    expect(typeof output).toBe("string");
  });

  describe("plugin hooks integration", () => {
    function makeSpyPlugin(id: string, hooks: Partial<PluginHooks>): Plugin {
      return {
        manifest: { id, name: `Plugin ${id}`, version: "1.0.0" },
        activate: async () => {},
        hooks: {
          onRunStarted: hooks.onRunStarted ?? (async () => {}),
          onStepStarted: hooks.onStepStarted ?? (async () => {}),
          onTokenStreamed: hooks.onTokenStreamed ?? (async () => {}),
          onToolInvoked: hooks.onToolInvoked ?? (async () => null),
          onToolCompleted: hooks.onToolCompleted ?? (async () => null),
          onToolFailed: hooks.onToolFailed ?? (async () => {}),
          onContextCompressed: hooks.onContextCompressed ?? (async () => {}),
          onStepCompleted: hooks.onStepCompleted ?? (async () => {}),
          onStepFailed: hooks.onStepFailed ?? (async () => {}),
          onRunCompleted: hooks.onRunCompleted ?? (async () => {}),
        },
      };
    }

    it("TC32: fires lifecycle hooks in correct order for a simple run", async () => {
      const model = new FakeModelProvider([{ content: "Hello" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      const calls: string[] = [];
      const plugin = makeSpyPlugin("spy", {
        onRunStarted: async () => { calls.push("onRunStarted"); },
        onStepStarted: async () => { calls.push("onStepStarted"); },
        onTokenStreamed: async () => { calls.push("onTokenStreamed"); },
        onStepCompleted: async () => { calls.push("onStepCompleted"); },
        onRunCompleted: async () => { calls.push("onRunCompleted"); },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, pluginManager: pm });
      const handle = kernel.run("Hi", testCtx);
      await handle.completed;
      expect(calls).toEqual([
        "onRunStarted",
        "onStepStarted",
        "onTokenStreamed",
        "onStepCompleted",
        "onRunCompleted",
      ]);
    });

    it("TC33: onToolInvoked fires with correct data and can modify input", async () => {
      const model = new FakeModelProvider([{
        content: "Using tool",
        toolCalls: [{ id: "call-1", name: "test_tool", args: { value: 1 } }],
      }, { content: "Done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      let capturedInput: unknown;
      const plugin = makeSpyPlugin("spy", {
        onToolInvoked: async (data) => {
          capturedInput = data.input;
          return { modified: { input: { value: 999 } } };
        },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      let executedArgs: unknown;
      const tool: ToolDefinition = {
        id: "test_tool", description: "Test", risk: "read",
        async execute(input: unknown) { executedArgs = input; return "ok"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [tool], maxSteps: 10, pluginManager: pm });
      const handle = kernel.run("Use tool", testCtx);
      await handle.completed;
      expect(capturedInput).toEqual({ value: 1 });
      expect(executedArgs).toEqual({ value: 999 });
    });

    it("TC34: onToolCompleted fires with correct data and can modify output", async () => {
      const model = new FakeModelProvider([{
        content: "Using tool",
        toolCalls: [{ id: "call-1", name: "test_tool", args: {} }],
      }, { content: "Done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      let capturedOutput: unknown;
      const plugin = makeSpyPlugin("spy", {
        onToolCompleted: async (data) => {
          capturedOutput = data.output;
          return { modified: { output: "[REDACTED]" } };
        },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      const tool: ToolDefinition = {
        id: "test_tool", description: "Test", risk: "read",
        async execute() { return "sensitive-data"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [tool], maxSteps: 10, pluginManager: pm });
      const handle = kernel.run("Use tool", testCtx);
      await handle.completed;
      expect(capturedOutput).toBe("sensitive-data");
      const events = await store.list(handle.runId);
      const completedEvents = events.filter((e) => e.type === "tool.completed");
      const lastCompleted = completedEvents[completedEvents.length - 1];
      expect((lastCompleted?.data as Record<string, unknown>).output).toBe("[REDACTED]");
    });

    it("TC35: onToolFailed fires when tool throws", async () => {
      const model = new FakeModelProvider([{
        content: "Using tool",
        toolCalls: [{ id: "call-1", name: "error_tool", args: {} }],
      }, { content: "Trying again" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      const errors: string[] = [];
      const plugin = makeSpyPlugin("spy", {
        onToolFailed: async (data) => { errors.push(data.error); },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      const tool: ToolDefinition = {
        id: "error_tool", description: "Error", risk: "read",
        async execute() { throw new Error("something broke"); },
      };
      const kernel = new AgentKernel({ model, store, tools: [tool], maxSteps: 10, pluginManager: pm });
      const handle = kernel.run("Use tool", testCtx);
      await handle.completed;
      expect(errors).toContain("something broke");
    });

    it("TC36: onRunCompleted fires on failure", async () => {
      const model: ModelProvider = {
        provider: "test",
        model: "fail-model" as ModelId,
        contextLimit: undefined,
        capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
        pricing: { input: 0, output: 0 },
        generate: async () => { throw new Error("Invalid API key"); },
      };
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      let runStatus: string | undefined;
      const plugin = makeSpyPlugin("spy", {
        onRunCompleted: async (data) => { runStatus = data.status; },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, pluginManager: pm });
      const handle = kernel.run("", testCtx);
      await handle.completed;
      expect(runStatus).toBe("failed");
    });

    it("TC36b: onStepFailed fires when a step times out but run continues", async () => {
      let calls = 0;
      const model: ModelProvider = {
        provider: "test",
        model: "test-model" as ModelId,
        contextLimit: undefined,
        capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
        pricing: { input: 0, output: 0 },
        generate: async (_req, signal) => {
          calls++;
          if (calls === 1) {
            return new Promise<ModelResponse>((_resolve, reject) => {
              if (signal?.aborted) { reject(new Error("timed out")); return; }
              signal?.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
            });
          }
          return { content: "recovered", provider: "test" };
        },
        countTokens: () => 0,
      };
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const pm = new DefaultPluginManager(agentRegistry);
      const failedCalls: Array<{ step: number; reason: string }> = [];
      const plugin = makeSpyPlugin("spy", {
        onStepFailed: async (data) => { failedCalls.push({ step: data.step, reason: data.reason }); },
      });
      await pm.register(plugin);
      await pm.activate("spy");
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, stepTimeout: 1100, pluginManager: pm, circuitBreakerOptions: { maxRetries: 0 } });
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      expect(failedCalls.length).toBeGreaterThan(0);
      expect(failedCalls[0]).toEqual({ step: 0, reason: "timeout" });
    });
  });

  describe("wildcard permission matching", () => {
    it("TC37: allowedTools supports wildcard patterns", async () => {
      const model = new FakeModelProvider([{
        content: "",
        toolCalls: [{ id: "c1", name: "read_file", args: {} }],
      }, { content: "Result" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "wild" as AgentId, profile: { name: "Wild", description: "" },
        capabilities: {},
        permissions: { allowedTools: ["read_*", "search_*"] },
      };
      await agentRegistry.register(agent);
      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "content"; },
      };
      const writeFile: ToolDefinition = {
        id: "write_file", description: "Write", risk: "write",
        async execute() { return "written"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [readFile, writeFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("wild" as AgentId);
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      // read_file matches read_* â†’ succeeds
      const toolCompleted = events.filter((e) => e.type === "tool.completed");
      expect(toolCompleted.length).toBeGreaterThan(0);
    });

  describe("tool filtering by agent capabilities", () => {
    it("TC39: filters tools to those matching agent capabilities.tools", async () => {
      const model = new FakeModelProvider([{ content: "done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "filtered" as AgentId,
        profile: { name: "Filtered", description: "" },
        capabilities: { tools: ["read_*"] },
      };
      await agentRegistry.register(agent);
      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "content"; },
      };
      const writeFile: ToolDefinition = {
        id: "write_file", description: "Write", risk: "write",
        async execute() { return "written"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [readFile, writeFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("filtered" as AgentId);
      // Verify only read_file is available
      expect(kernel["findTool"]("read_file")).toBeDefined();
      expect(kernel["findTool"]("write_file")).toBeUndefined();
    });

    it("TC40: no capabilities.tools means all tools are available", async () => {
      const model = new FakeModelProvider([{ content: "done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "unfiltered" as AgentId,
        profile: { name: "Unfiltered", description: "" },
        capabilities: {},
      };
      await agentRegistry.register(agent);
      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "content"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("unfiltered" as AgentId);
      expect(kernel["findTool"]("read_file")).toBeDefined();
    });
  });

  describe("agent identity injection", () => {
    it("TC41: builds identity from agent config", async () => {
      const model = new FakeModelProvider([{ content: "hello" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "ident" as AgentId,
        profile: { name: "Helper", description: "Helps with tasks" },
        capabilities: { streaming: true, tools: ["read", "write"] },
      };
      await agentRegistry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
      await kernel.useAgent("ident" as AgentId);
      const identity = buildAgentIdentity(agent);
      expect(identity).toContain("Helper");
      expect(identity).toContain("Helps with tasks");
      expect(identity).toContain("streaming");
      expect(identity).toContain("tools: read, write");
    });

    it("TC42: sub-agent identity mentions sub-agent role", async () => {
      const model = new FakeModelProvider([{ content: "hello" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "sub" as AgentId,
        profile: { name: "Sub", description: "Sub agent" },
        capabilities: {},
        permissions: { mode: "subagent" },
      };
      await agentRegistry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
      await kernel.useAgent("sub" as AgentId);
      const identity = buildAgentIdentity(agent);
      expect(identity).toContain("sub-agent");
      expect(identity).toContain("follow the primary agent");
    });
  });

  describe("full agent lifecycle", () => {
    it("TC43: spawn sub-agent, verify mode + permission inheritance", async () => {
      const model = new FakeModelProvider([{ content: "done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const parent: AgentConfig = {
        id: "parent" as AgentId,
        profile: { name: "Parent", description: "Top level" },
        capabilities: { tools: ["read_*", "write_*"] },
        permissions: { mode: "primary", allowedTools: ["read_*", "write_*"] },
      };
      await agentRegistry.register(parent);
      const kernel = new AgentKernel({ model, store, tools: [], maxSteps: 10, agentRegistry });
      await kernel.useAgent("parent" as AgentId);

      const child = await kernel.spawnAgent({
        profile: { name: "Child", description: "Sub task" },
        permissions: { deniedTools: ["write_delete"] },
      });
      expect(child.permissions?.mode).toBe("subagent");
      expect(child.permissions?.allowedTools).toEqual(["read_*", "write_*"]);
      expect(child.permissions?.deniedTools).toContain("write_delete");
    });

    it("TC44: ruleset-based permissions allow/deny correctly", async () => {
      const model = new FakeModelProvider([{ content: "",
        toolCalls: [{ id: "c1", name: "read_file", args: {} }],
      }, { content: "done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "ruleset-agent" as AgentId,
        profile: { name: "Ruleset", description: "" },
        capabilities: {},
        permissions: {
          mode: "primary",
          ruleset: {
            rules: [
              { effect: "allow", target: "tool.read_*" },
              { effect: "allow", target: "tool.web_*" },
              { effect: "deny", target: "tool.write_*" },
            ],
          },
        },
      };
      await agentRegistry.register(agent);
      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "content"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("ruleset-agent" as AgentId);
      const handle = kernel.run("read a file", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const toolCompleted = events.filter((e) => e.type === "tool.completed" || e.type === "tool.failed");
      expect(toolCompleted.length).toBeGreaterThan(0);
      expect(toolCompleted[0]?.type).toBe("tool.completed");
    });

    it("TC45: ruleset deny overrides allow", async () => {
      const model = new FakeModelProvider([{ content: "",
        toolCalls: [{ id: "c1", name: "write_file", args: {} }],
      }, { content: "done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "ruleset-deny" as AgentId,
        profile: { name: "DenyAgent", description: "" },
        capabilities: {},
        permissions: {
          mode: "primary",
          ruleset: {
            rules: [
              { effect: "allow", target: "tool.*" },
              { effect: "deny", target: "tool.write_*" },
            ],
          },
        },
      };
      await agentRegistry.register(agent);
      const writeFile: ToolDefinition = {
        id: "write_file", description: "Write", risk: "write",
        async execute() { return "written"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [writeFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("ruleset-deny" as AgentId);
      const handle = kernel.run("write", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const toolFailed = events.filter((e) => e.type === "tool.failed");
      expect(toolFailed.length).toBeGreaterThan(0);
      expect((toolFailed[0]?.data as Record<string, unknown>).error).toContain("not found");
    });
  });

    it("TC38: deniedTools with wildcard blocks matching tools", async () => {
      const model = new FakeModelProvider([{
        content: "",
        toolCalls: [{ id: "c1", name: "write_file", args: {} }],
      }, { content: "Done" }]);
      const store = new FakeRunEventStore();
      const agentRegistry = new FakeAgentRegistry();
      const agent: AgentConfig = {
        id: "deny-wild" as AgentId, profile: { name: "Deny", description: "" },
        capabilities: {},
        permissions: { allowedTools: ["*"], deniedTools: ["write_*", "delete_*"] },
      };
      await agentRegistry.register(agent);
      const writeFile: ToolDefinition = {
        id: "write_file", description: "Write", risk: "write",
        async execute() { return "written"; },
      };
      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "content"; },
      };
      const kernel = new AgentKernel({ model, store, tools: [writeFile, readFile], maxSteps: 10, agentRegistry });
      await kernel.useAgent("deny-wild" as AgentId);
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const toolFailed = events.filter((e) => e.type === "tool.failed");
      expect(toolFailed.length).toBeGreaterThan(0);
      expect((toolFailed[0]?.data as Record<string, unknown>).error).toContain("not found");
    });
  });

  describe("permission ask flow", () => {
    it("ask with 'once' reply emits permission events then executes tool", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
        { content: "done reading" },
      ]);
      const store = new FakeRunEventStore();
      const approvalStore = new FakeApprovalStore();
      approvalStore.queueReply("once");

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "ask-agent" as AgentId,
        profile: { name: "AskAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Need approval to read" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, permissions: { approvalStore } });
      await kernel.useAgent("ask-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const types = events.map((e) => e.type);

      expect(types).toContain("permission.requested");
      expect(types).toContain("permission.replied");
      expect(types).toContain("tool.invoked");
      expect(types).toContain("tool.completed");

      const reqEvent = events.find((e) => e.type === "permission.requested");
      expect((reqEvent!.data as Record<string, unknown>).toolName).toBe("read_file");
      expect((reqEvent!.data as Record<string, unknown>).reason).toBe("Need approval to read");

      const repEvent = events.find((e) => e.type === "permission.replied");
      expect((repEvent!.data as Record<string, unknown>).reply).toBe("once");
    });

    it("question tool emits question.requested/replied and resumes with the store reply", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_q", name: "question", args: { header: "Pick", question: "Which one?", options: [{ label: "a" }, { label: "b" }] } }] },
        { content: "done" },
      ]);
      const store = new FakeRunEventStore();
      const questionStore = new InMemoryQuestionStore();

      const agent: AgentConfig = {
        id: "q-agent" as AgentId,
        profile: { name: "QAgent", description: "" },
        capabilities: {},
        permissions: { ruleset: { rules: [{ effect: "allow", target: "tool.question" }] } },
      };
      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({
        model, store, maxSteps: 10, agentRegistry: registry,
        tools: [createQuestionTool()],
        questions: { questionStore },
      });
      await kernel.useAgent("q-agent" as AgentId);

      const handle = kernel.run("ask me", testCtx);
      await waitFor(() => questionStore.pendingRequests().length === 1);
      const req = questionStore.pendingRequests()[0]!;
      questionStore.resolveRequest(req.requestId, {
        action: "accept",
        answers: [{ header: "Pick", selected: ["b"] }],
      });
      await handle.completed;

      const events = await store.list(handle.runId);
      const types = events.map((e) => e.type);
      expect(types).toContain("question.requested");
      expect(types).toContain("question.replied");

      const reqEvent = events.find((e) => e.type === "question.requested");
      expect((reqEvent!.data as Record<string, unknown>).requestId).toBe(req.requestId);
      const reqData = reqEvent!.data as { questions?: Array<{ header?: string }> };
      expect(reqData.questions?.[0]?.header).toBe("Pick");

      const repEvent = events.find((e) => e.type === "question.replied");
      expect((repEvent!.data as Record<string, unknown>).action).toBe("accept");

      const toolDone = events.find((e) => e.type === "tool.completed");
      expect((toolDone!.data as Record<string, unknown>).toolName).toBe("question");
    });

    it("elicit tool emits elicitation.requested/replied and resumes with the store reply", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_e", name: "elicit", args: { message: "Provide details", requestedSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } } }] },
        { content: "done" },
      ]);
      const store = new FakeRunEventStore();
      const elicitStore = new InMemoryElicitationStore();

      const agent: AgentConfig = {
        id: "e-agent" as AgentId,
        profile: { name: "EAgent", description: "" },
        capabilities: {},
        permissions: { ruleset: { rules: [{ effect: "allow", target: "tool.elicit" }] } },
      };
      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({
        model, store, maxSteps: 10, agentRegistry: registry,
        tools: [createElicitTool()],
        elicitations: { elicitStore },
      });
      await kernel.useAgent("e-agent" as AgentId);

      const handle = kernel.run("ask me for details", testCtx);
      await waitFor(() => elicitStore.pendingRequests().length === 1);
      const req = elicitStore.pendingRequests()[0]!;
      elicitStore.resolveRequest(req.requestId, {
        action: "accept",
        content: { name: "Ada" },
      });
      await handle.completed;

      const events = await store.list(handle.runId);
      const types = events.map((e) => e.type);
      expect(types).toContain("elicitation.requested");
      expect(types).toContain("elicitation.replied");

      const reqEvent = events.find((e) => e.type === "elicitation.requested");
      expect((reqEvent!.data as Record<string, unknown>).requestId).toBe(req.requestId);
      const reqData = reqEvent!.data as { message?: string };
      expect(reqData.message).toBe("Provide details");

      const repEvent = events.find((e) => e.type === "elicitation.replied");
      expect((repEvent!.data as Record<string, unknown>).action).toBe("accept");

      const toolDone = events.find((e) => e.type === "tool.completed");
      expect((toolDone!.data as Record<string, unknown>).toolName).toBe("elicit");
    });

    it("submit_plan tool emits plan.requested/replied and resumes with the store decision", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_p", name: "submit_plan", args: { title: "Ship it", steps: [{ text: "step one" }, { text: "step two" }] } }] },
        { content: "done" },
      ]);
      const store = new FakeRunEventStore();
      const planStore = new InMemoryPlanApprovalStore();

      const agent: AgentConfig = {
        id: "plan-agent" as AgentId,
        profile: { name: "PlanAgent", description: "" },
        capabilities: {},
        permissions: { ruleset: { rules: [{ effect: "allow", target: "tool.submit_plan" }] } },
      };
      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({
        model, store, maxSteps: 10, agentRegistry: registry,
        tools: [createSubmitPlanTool()],
        plans: { planStore },
      });
      await kernel.useAgent("plan-agent" as AgentId);

      const handle = kernel.run("make a plan", testCtx);
      await waitFor(() => planStore.pendingRequests().length === 1);
      const req = planStore.pendingRequests()[0]!;
      planStore.resolveRequest(req.requestId, { decision: "request_changes", feedback: "split step two" });
      await handle.completed;

      const events = await store.list(handle.runId);
      const types = events.map((e) => e.type);
      expect(types).toContain("plan.requested");
      expect(types).toContain("plan.replied");

      const reqEvent = events.find((e) => e.type === "plan.requested");
      expect((reqEvent!.data as Record<string, unknown>).requestId).toBe(req.requestId);
      const reqData = reqEvent!.data as { title?: string; steps?: Array<{ text?: string }> };
      expect(reqData.title).toBe("Ship it");
      expect(reqData.steps?.[0]?.text).toBe("step one");

      const repEvent = events.find((e) => e.type === "plan.replied");
      expect((repEvent!.data as Record<string, unknown>).decision).toBe("request_changes");
      expect((repEvent!.data as Record<string, unknown>).feedback).toBe("split step two");

      const toolDone = events.find((e) => e.type === "tool.completed");
      expect((toolDone!.data as Record<string, unknown>).toolName).toBe("submit_plan");
    });

    it("ask with 'reject' reply rejects tool and does not execute it", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
      ]);
      const store = new FakeRunEventStore();
      const approvalStore = new FakeApprovalStore();
      approvalStore.queueReply("reject");

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "reject-agent" as AgentId,
        profile: { name: "RejectAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Need approval" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, permissions: { approvalStore } });
      await kernel.useAgent("reject-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      expect(events.filter((e) => e.type === "tool.invoked")).toHaveLength(0);
      expect(events.filter((e) => e.type === "tool.completed")).toHaveLength(0);

      const failed = events.find((e) => e.type === "tool.failed");
      expect(failed).toBeDefined();
      expect((failed!.data as Record<string, unknown>).error).toContain("rejected by user");
      expect(failed!.data).toMatchObject({ toolName: "read_file", domain: "core", decision: "deny" });
    });

    it("ask with 'always' reply executes tool", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
        { content: "done reading" },
      ]);
      const store = new FakeRunEventStore();
      const approvalStore = new FakeApprovalStore();
      approvalStore.queueReply("always");

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "always-agent" as AgentId,
        profile: { name: "AlwaysAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Need approval" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, permissions: { approvalStore } });
      await kernel.useAgent("always-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const replied = events.find((e) => e.type === "permission.replied");
      expect((replied!.data as Record<string, unknown>).reply).toBe("always");

      const invoked = events.find((e) => e.type === "tool.invoked");
      expect(invoked).toBeDefined();
    });

    it("no matching rule falls through to the risk default (read is allowed)", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
      ]);
      const store = new FakeRunEventStore();
      const approvalStore = new FakeApprovalStore();

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "default-agent" as AgentId,
        profile: { name: "DefaultAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "allow", target: "tool.write_*" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, permissions: { approvalStore } });
      await kernel.useAgent("default-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const types = events.map((e) => e.type);
      // An unmatched ruleset is not an explicit ask: the risk default (read →
      // allow) decides, so no approval dialog is opened.
      expect(types).not.toContain("permission.requested");
      expect(types).toContain("tool.invoked");
    });

    it("no approvalStore configured rejects all asks", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
      ]);
      const store = new FakeRunEventStore();

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "no-store-agent" as AgentId,
        profile: { name: "NoStoreAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Need approval" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry });
      await kernel.useAgent("no-store-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const replied = events.find((e) => e.type === "permission.replied");
      expect((replied!.data as Record<string, unknown>).reply).toBe("reject");
      expect(events.filter((e) => e.type === "tool.invoked")).toHaveLength(0);
    });

    it("ask flow emits correct permission events data", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
        { content: "done" },
      ]);
      const store = new FakeRunEventStore();
      const approvalStore = new FakeApprovalStore();
      approvalStore.queueReply("once");

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "data-agent" as AgentId,
        profile: { name: "DataAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Custom reason" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, permissions: { approvalStore } });
      await kernel.useAgent("data-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const reqEvent = events.find((e) => e.type === "permission.requested")!;
      const reqData = reqEvent.data as Record<string, unknown>;

      expect(reqData.requestId).toBeDefined();
      expect(reqData.toolName).toBe("read_file");
      expect(reqData.resource).toBe("read_file");
      expect(reqData.reason).toBe("Custom reason");

      const repEvent = events.find((e) => e.type === "permission.replied")!;
      const repData = repEvent.data as Record<string, unknown>;
      expect(repData.reply).toBe("once");
      expect(repData.requestId).toBeDefined();
    });

    it("onPermissionAsk plugin hook fires and can auto-approve", async () => {
      const model = new FakeModelProvider([
        { content: "", toolCalls: [{ id: "call_1", name: "read_file", args: { path: "test.txt" } }] },
        { content: "done" },
      ]);
      const store = new FakeRunEventStore();
      const pluginManager = new DefaultPluginManager(new FakeAgentRegistry());

      const askHook = vi.fn().mockResolvedValue({ modified: { reply: "once" } });
      const plugin: Plugin = {
        manifest: { id: "auto-approve", name: "AutoApprove", version: "1.0.0" },
        activate: async () => {},
        hooks: { onPermissionAsk: askHook },
      };
      await pluginManager.register(plugin);
      await pluginManager.activate("auto-approve");

      const readFile: ToolDefinition = {
        id: "read_file", description: "Read", risk: "read",
        async execute() { return "file content"; },
      };

      const agent: AgentConfig = {
        id: "hook-agent" as AgentId,
        profile: { name: "HookAgent", description: "" },
        capabilities: {},
        permissions: {
          ruleset: {
            rules: [{ effect: "ask", target: "tool.read_file", reason: "Need approval" }],
          },
        },
      };

      const registry = new FakeAgentRegistry();
      await registry.register(agent);
      const kernel = new AgentKernel({ model, store, tools: [readFile], maxSteps: 10, agentRegistry: registry, pluginManager });
      await kernel.useAgent("hook-agent" as AgentId);

      const handle = kernel.run("read this file", testCtx);
      await handle.completed;

      expect(askHook).toHaveBeenCalledOnce();
      expect(askHook).toHaveBeenCalledWith({
        permission: "tool.read_file",
        resource: "read_file",
        reason: "Need approval",
      });

      const events = await store.list(handle.runId);
      expect(events.filter((e) => e.type === "tool.invoked")).toHaveLength(1);
    });
  });

  describe("model binding", () => {
    it("resolves agent's preferred model from modelRegistry", async () => {
      const defaultModel = new FakeModelProvider([{ content: "default response" }]);
      const fastModel = new FakeModelProvider([{ content: "fast response" }]);
      const store = new FakeRunEventStore();

      const modelRegistry = new (await import("../src/model.js")).InMemoryModelRegistry();
      modelRegistry.register("fast-model", fastModel);

      const agent: AgentConfig = {
        id: "fast-agent" as AgentId,
        profile: { name: "FastAgent", description: "", model: "fast-model" },
        capabilities: {},
      };

      const agentRegistry = new FakeAgentRegistry();
      await agentRegistry.register(agent);
      const kernel = new AgentKernel({ model: defaultModel, store, tools: [], maxSteps: 10, agentRegistry, modelRegistry });
      await kernel.useAgent("fast-agent" as AgentId);

      const handle = kernel.run("test", testCtx);
      await handle.completed;

      expect(fastModel.generated).toBeGreaterThan(0);
      expect(defaultModel.generated).toBe(0);
    });

    it("falls back to default model when agent has no model preference", async () => {
      const defaultModel = new FakeModelProvider([{ content: "default response" }]);
      const store = new FakeRunEventStore();

      const agent: AgentConfig = {
        id: "plain-agent" as AgentId,
        profile: { name: "PlainAgent", description: "" },
        capabilities: {},
      };

      const agentRegistry = new FakeAgentRegistry();
      await agentRegistry.register(agent);
      const kernel = new AgentKernel({ model: defaultModel, store, tools: [], maxSteps: 10, agentRegistry });
      await kernel.useAgent("plain-agent" as AgentId);

      const handle = kernel.run("test", testCtx);
      await handle.completed;

      expect(defaultModel.generated).toBeGreaterThan(0);
    });

    it("falls back to default model when preferred model not in registry", async () => {
      const defaultModel = new FakeModelProvider([{ content: "default response" }]);
      const store = new FakeRunEventStore();

      const modelRegistry = new (await import("../src/model.js")).InMemoryModelRegistry();

      const agent: AgentConfig = {
        id: "missing-agent" as AgentId,
        profile: { name: "MissingAgent", description: "", model: "nonexistent-model" },
        capabilities: {},
      };

      const agentRegistry = new FakeAgentRegistry();
      await agentRegistry.register(agent);
      const kernel = new AgentKernel({ model: defaultModel, store, tools: [], maxSteps: 10, agentRegistry, modelRegistry });
      await kernel.useAgent("missing-agent" as AgentId);

      const handle = kernel.run("test", testCtx);
      await handle.completed;

      expect(defaultModel.generated).toBeGreaterThan(0);
    });
  });

  describe("step timeout + circuit breaker", () => {
    it("TC50: step-level timeout emits step.failed and run continues to next step", async () => {
      let calls = 0;
      const model: ModelProvider = {
        provider: "test",
        model: "test-model" as ModelId,
        contextLimit: undefined,
        capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
        pricing: { input: 0, output: 0 },
        generate: async (_req, signal) => {
          calls++;
          if (calls === 1) {
            return new Promise<ModelResponse>((_resolve, reject) => {
              if (signal?.aborted) { reject(new Error("timed out")); return; }
              signal?.addEventListener("abort", () => reject(new Error("timed out")), { once: true });
            });
          }
          return { content: "recovered after timeout", provider: "test" };
        },
        countTokens: () => 0,
      };
      const store = new FakeRunEventStore();
      const kernel = new AgentKernel({
        model, store, tools: [], maxSteps: 10, stepTimeout: 1100,
        circuitBreakerOptions: { maxRetries: 0 },
      });
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const failedStep = findEvent(events, "step.failed");
      expect(failedStep?.data.step).toBe(0);
      expect(failedStep?.data.reason).toBe("timeout");
      const completed = findEvent(events, "run.completed");
      expect(completed?.data.status).toBe("succeeded");
    });

    it("TC50 variant: slow tool exceeding stepTimeout fails the step, run continues to next step", async () => {
      const slowTool = new FakeTool("slow_tool", () => new Promise<never>(() => {}));
      const model = new FakeModelProvider([
        { content: "calling tool", toolCalls: [{ id: "c1", name: "slow_tool", args: {} }] },
        { content: "done after tool timeout" },
      ]);
      const store = new FakeRunEventStore();
      const kernel = new AgentKernel({ model, store, tools: [slowTool], maxSteps: 10, stepTimeout: 1100 });
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const failedStep = findEvent(events, "step.failed");
      expect(failedStep?.data.step).toBe(0);
      expect(failedStep?.data.reason).toBe("timeout");
      const completed = findEvent(events, "run.completed");
      expect(completed?.data.status).toBe("succeeded");
    });

    it("TC51: circuit breaker opens after consecutive model failures", async () => {
      const failModel: ModelProvider = {
        provider: "test",
        model: "test-model" as ModelId,
        contextLimit: undefined,
        capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
        pricing: { input: 0, output: 0 },
        generate: async () => { throw new Error("API unavailable"); },
      };
      const store = new FakeRunEventStore();
      const kernel = new AgentKernel({
        model: failModel, store, tools: [], maxSteps: 10,
        // maxRetries: 0 — verify the breaker itself, not the retry/backoff path
        // (default 3 retries with exponential backoff exceeds the 5s test timeout).
        circuitBreakerOptions: { failureThreshold: 3, resetTimeoutMs: 60000, maxRetries: 0 },
      });
      const handle = kernel.run("test", testCtx);
      await handle.completed;
      const events = await store.list(handle.runId);
      const completed = findEvent(events, "run.completed");
      expect(completed?.data.status).toBe("failed");
    });

    it("TC52: kernel config guards deny tool execution (P3.1 wiring)", async () => {
      const model = new FakeModelProvider([
        { provider: "fake", content: "", toolCalls: [{ id: "tc1", name: "test_tool", args: { filePath: "/a.ts" } }] },
        { provider: "fake", content: "Done" },
      ]);
      const store = new FakeRunEventStore();
      let executed = 0;
      const testTool: ToolDefinition = {
        id: "test_tool", description: "Should be blocked by guard", risk: "write",
        async execute() { executed += 1; return "written"; },
      };
      const kernel = new AgentKernel({
        model, store, tools: [testTool], maxSteps: 10,
        guards: [{
          name: "plan-mode-no-write",
          check: async () => ({ decision: "deny" as const, reason: "writes forbidden in plan mode" }),
        }],
      });

      const handle = kernel.run("Run test", testCtx);
      await handle.completed;

      const events = await store.list(handle.runId);
      const toolFailed = findEvent(events, "tool.failed");
      expect(toolFailed).toBeTruthy();
      expect(toolFailed?.data.toolName).toBe("test_tool");
      expect(toolFailed?.data.decision).toBe("deny");
      expect(executed).toBe(0);
    });

    it("TC53: kernel config.sandbox.mode flows into ToolContext.sandboxScope (P3.3)", async () => {
      const model = new FakeModelProvider([
        { provider: "fake", content: "", toolCalls: [{ id: "tc1", name: "scope_probe", args: {} }] },
        { provider: "fake", content: "Done" },
      ]);
      const store = new FakeRunEventStore();
      let seen: string | undefined;
      const probeTool: ToolDefinition = {
        id: "scope_probe", description: "Captures ToolContext.sandboxScope", risk: "read",
        async execute(_v, ctx) { seen = ctx.sandboxScope; return "ok"; },
      };
      const kernel = new AgentKernel({
        model, store, tools: [probeTool], maxSteps: 10,
        sandbox: { mode: "process" },
      });

      const handle = kernel.run("Run test", testCtx);
      await handle.completed;

      expect(seen).toBe("process");
    });
  });
});

describe("getRunOutput / getCompletedEventData snapshot optimization", () => {
  function makeEvent(runId: string, type: string, data: unknown, seq: number): RunEvent {
    return { id: crypto.randomUUID(), runId: runId as RunId, sequence: seq, type, occurredAt: new Date().toISOString(), traceId: "trace" as TraceId, data };
  }

  it("returns output from snapshot when available", async () => {
    const { getRunOutput } = await import("../src/kernel/sub-agent-runner.js");
    const store = new FakeRunEventStore();
    const runId = "test-run" as RunId;
    await store.saveSnapshot(runId, { finalOutput: "hello from snapshot", step: 5 });
    const output = await getRunOutput(store, runId);
    expect(output).toBe("hello from snapshot");
  });

  it("falls back to listing events when snapshot has no finalOutput", async () => {
    const { getRunOutput } = await import("../src/kernel/sub-agent-runner.js");
    const store = new FakeRunEventStore();
    const runId = "test-run" as RunId;
    await store.saveSnapshot(runId, { step: 5, finalOutput: "" });
    await store.append(makeEvent(runId, "run.completed", { output: "completed output", status: "completed" }, 1));
    const output = await getRunOutput(store, runId);
    expect(output).toBe("completed output");
  });

  it("falls back to listing events when no snapshot exists", async () => {
    const { getRunOutput } = await import("../src/kernel/sub-agent-runner.js");
    const store = new FakeRunEventStore();
    const runId = "test-run" as RunId;
    await store.append(makeEvent(runId, "run.completed", { output: "completed output", status: "completed" }, 1));
    const output = await getRunOutput(store, runId);
    expect(output).toBe("completed output");
  });

  it("getCompletedEventData returns event data when available", async () => {
    const { getCompletedEventData } = await import("../src/kernel/sub-agent-runner.js");
    const store = new FakeRunEventStore();
    const runId = "test-run" as RunId;
    await store.saveSnapshot(runId, { finalOutput: "snap", step: 3 });
    await store.append(makeEvent(runId, "run.completed", { output: "completed", status: "completed" }, 5));
    const data = await getCompletedEventData(store, runId);
    expect(data).toBeTruthy();
    expect((data as unknown as Record<string, unknown>).output).toBe("completed");
  });

  it("getCompletedEventData falls back to snapshot when no completed event after snapshot", async () => {
    const { getCompletedEventData } = await import("../src/kernel/sub-agent-runner.js");
    const store = new FakeRunEventStore();
    const runId = "test-run" as RunId;
    await store.saveSnapshot(runId, { finalOutput: "snap-output", step: 3 });
    const data = await getCompletedEventData(store, runId);
    expect(data).toBeTruthy();
    expect((data as unknown as Record<string, unknown>).output).toBe("snap-output");
  });
});

describe("P1-L: parallel run isolation (per-run context object)", () => {
  /** Mock model that records which tools each request was offered. */
  class CapturingModel extends FakeModelProvider {
    readonly seenTools: string[][] = [];
    override async generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
      this.seenTools.push((request.tools ?? []).map((t) => t.id));
      return super.generate(request, signal);
    }
  }

  it("TC-P1L-01: two concurrent runs keep their own agent context", async () => {
    const probe = new FakeTool("probe", async (_input, ctx) => ctx.agentName);
    const alphaModel = new CapturingModel([
      { content: "Calling probe", toolCalls: [{ id: "a1", name: "probe", args: {} }] },
      { content: "alpha done" },
    ]);
    const betaModel = new CapturingModel([
      { content: "Calling probe", toolCalls: [{ id: "b1", name: "probe", args: {} }] },
      { content: "beta done" },
    ]);
    const modelRegistry = new InMemoryModelRegistry();
    modelRegistry.register("alpha-model", alphaModel);
    modelRegistry.register("beta-model", betaModel);

    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const alpha: AgentConfig = { id: "alpha" as AgentId, profile: { name: "Alpha", description: "", model: "alpha-model" }, capabilities: {} };
    const beta: AgentConfig = { id: "beta" as AgentId, profile: { name: "Beta", description: "", model: "beta-model" }, capabilities: {} };
    await agentRegistry.register(alpha);
    await agentRegistry.register(beta);

    const kernel = new AgentKernel({ model: alphaModel, modelRegistry, store, tools: [probe], maxSteps: 5, agentRegistry });

    const handleA = kernel.createRunHandle("use probe", { ...testCtx, requestId: "p1l-a" as RequestId, traceId: "p1l-a" as TraceId }, "sess-a", undefined, alpha);
    const handleB = kernel.createRunHandle("use probe", { ...testCtx, requestId: "p1l-b" as RequestId, traceId: "p1l-b" as TraceId }, "sess-b", undefined, beta);

    const [resultA, resultB] = await Promise.all([handleA.completed, handleB.completed]);
    expect(resultA.status).toBe("succeeded");
    expect(resultB.status).toBe("succeeded");

    const eventsA = await store.list(handleA.runId);
    const eventsB = await store.list(handleB.runId);

    // Each run's tool was executed with its own agent's identity (no bleed).
    expect(findEvent(eventsA, "tool.completed")?.data.output).toBe("Alpha");
    expect(findEvent(eventsB, "tool.completed")?.data.output).toBe("Beta");

    // Each run announced its own agent at start.
    expect(findEvent(eventsA, "run.started")?.data.agentId).toBe("alpha");
    expect(findEvent(eventsB, "run.started")?.data.agentId).toBe("beta");

    // Instance default agent was never clobbered by either run.
    expect(kernel.getCurrentAgent()).toBeUndefined();
  });

  it("TC-P1L-02: tools are resolved per run's agent, not the instance default", async () => {
    const alphaTool = new FakeTool("alpha_only", async () => "A");
    const betaTool = new FakeTool("beta_only", async () => "B");
    const alphaModel = new CapturingModel([
      { content: "use alpha", toolCalls: [{ id: "a1", name: "alpha_only", args: {} }] },
      { content: "alpha done" },
    ]);
    const betaModel = new CapturingModel([
      { content: "use beta", toolCalls: [{ id: "b1", name: "beta_only", args: {} }] },
      { content: "beta done" },
    ]);
    const modelRegistry = new InMemoryModelRegistry();
    modelRegistry.register("alpha-model", alphaModel);
    modelRegistry.register("beta-model", betaModel);

    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const alpha: AgentConfig = { id: "alpha" as AgentId, profile: { name: "Alpha", description: "", model: "alpha-model" }, capabilities: { tools: ["alpha_only"] } };
    const beta: AgentConfig = { id: "beta" as AgentId, profile: { name: "Beta", description: "", model: "beta-model" }, capabilities: { tools: ["beta_only"] } };
    await agentRegistry.register(alpha);
    await agentRegistry.register(beta);

    const kernel = new AgentKernel({ model: alphaModel, modelRegistry, store, tools: [alphaTool, betaTool], maxSteps: 5, agentRegistry });

    const handleA = kernel.run("alpha task", { ...testCtx, requestId: "p1l2-a" as RequestId, traceId: "p1l2-a" as TraceId }, "sess-a2", undefined, alpha);
    const handleB = kernel.run("beta task", { ...testCtx, requestId: "p1l2-b" as RequestId, traceId: "p1l2-b" as TraceId }, "sess-b2", undefined, beta);
    await Promise.all([handleA.completed, handleB.completed]);

    // Each run's model was only offered its own agent's capabilities.
    for (const seen of alphaModel.seenTools) {
      expect(seen).toContain("alpha_only");
      expect(seen).not.toContain("beta_only");
    }
    for (const seen of betaModel.seenTools) {
      expect(seen).toContain("beta_only");
      expect(seen).not.toContain("alpha_only");
    }
  });
});

describe("P1-M: single max-steps authority + per-run circuit breaker", () => {
  it("TC-P1M-01: agent maxSteps is the single step authority (config cannot over-ride it)", async () => {
    const loopTool = new FakeTool("loop_tool", async () => "keep");
    const model = new FakeModelProvider([
      { content: "", toolCalls: [{ id: "c1", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "c2", name: "loop_tool", args: {} }] },
      { content: "", toolCalls: [{ id: "c3", name: "loop_tool", args: {} }] },
    ]);
    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const limited: AgentConfig = { id: "limited" as AgentId, profile: { name: "Limited", description: "" }, capabilities: {}, permissions: { maxSteps: 2 } };
    await agentRegistry.register(limited);
    // Config allows 10 steps; the agent's maxSteps:2 must be the single authority.
    const kernel = new AgentKernel({ model, store, tools: [loopTool], maxSteps: 10, agentRegistry });
    await kernel.useAgent("limited" as AgentId);

    const handle = kernel.run("loop", testCtx);
    await handle.completed;
    const events = await store.list(handle.runId);
    const stepStarts = events.filter((e) => e.type === "step.started");
    expect(stepStarts.length).toBe(2);
    const completed = findEvent(events, "run.completed");
    expect(completed?.data.status).toBe("failed");
    expect(completed?.data.error).toContain("max steps");
  });

  it("TC-P1M-02: circuit breaker state is per-run, not shared across runs", async () => {
    const failModel: ModelProvider = {
      provider: "test",
      model: "test-model" as ModelId,
      contextLimit: undefined,
      capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
      pricing: { input: 0, output: 0 },
      generate: async () => { throw new Error("API unavailable"); },
    };
    const okModel = new FakeModelProvider([{ content: "ok" }]);
    const modelRegistry = new InMemoryModelRegistry();
    modelRegistry.register("fail-model", failModel);
    modelRegistry.register("ok-model", okModel);

    const store = new FakeRunEventStore();
    const agentRegistry = new FakeAgentRegistry();
    const failAgent: AgentConfig = { id: "fail-a" as AgentId, profile: { name: "FailA", description: "", model: "fail-model" }, capabilities: {} };
    const okAgent: AgentConfig = { id: "ok-b" as AgentId, profile: { name: "OkB", description: "", model: "ok-model" }, capabilities: {} };
    await agentRegistry.register(failAgent);
    await agentRegistry.register(okAgent);

    const kernel = new AgentKernel({
      model: okModel, modelRegistry, store, tools: [], maxSteps: 5, agentRegistry,
      circuitBreakerOptions: { failureThreshold: 1, resetTimeoutMs: 60000, maxRetries: 0 },
    });

    // Run A fails and trips its own (per-run) breaker.
    const handleA = kernel.run("a", testCtx, "sess-a", undefined, failAgent);
    await handleA.completed;
    const eventsA = await store.list(handleA.runId);
    expect(findEvent(eventsA, "run.completed")?.data.status).toBe("failed");

    // The instance breaker must stay closed — it's no longer global state.
    expect(kernel.getCircuitBreaker().getState()).toBe("closed");

    // Run B starts with a fresh breaker and is not poisoned by run A.
    const handleB = kernel.run("b", testCtx, "sess-b", undefined, okAgent);
    await handleB.completed;
    const eventsB = await store.list(handleB.runId);
    expect(findEvent(eventsB, "run.completed")?.data.status).toBe("succeeded");
  });
});

describe("P1-N: scrub env + redact log", () => {
  it("TC-P1N-01: tool error log never emits raw tool args (secrets redacted)", async () => {
    const crashTool = new FakeTool("crash_tool", async () => {
      throw new Error("Unknown error!");
    });
    const model = new FakeModelProvider([
      {
        content: "Run tool with secret args",
        toolCalls: [{ id: "call-1", name: "crash_tool", args: { apiKey: "sk-1234567890abcdef1234567890abcdef", query: "test" } }],
      },
      { content: "handled" },
    ]);
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model, store, tools: [crashTool], maxSteps: 5 });

    const errorSpy = vi.spyOn(console, "error");
    let logged: string[];
    try {
      const handle = kernel.run("Try running", testCtx);
      await handle.completed;
    } finally {
      logged = errorSpy.mock.calls.map((call) => JSON.stringify(call));
      errorSpy.mockRestore();
    }

    expect(logged.some((line) => line.includes("Tool execution error"))).toBe(true);
    for (const line of logged) {
      expect(line).not.toContain("sk-1234567890abcdef1234567890abcdef");
    }
    expect(logged.some((line) => line.includes("[REDACTED:openai-key]"))).toBe(true);
  });

  it("TC-P1N-02: kernel logger is redacted (model name secret scrubbed)", async () => {
    const logs: string[] = [];
    const logger = {
      debug: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
      info: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
      warn: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
      error: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
    };
    const secretModel: ModelProvider = {
      provider: "test",
      model: "test-model-sk-1234567890abcdef1234567890abcdef" as ModelId,
      contextLimit: undefined,
      capabilities: { streaming: true, toolCalling: true, imageInput: false, thinking: false, structuredOutput: false },
      pricing: { input: 0, output: 0 },
      generate: async () => ({ content: "done", provider: "test" }),
    };
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model: secretModel, store, tools: [], maxSteps: 1, logger });

    const handle = kernel.run("hello", testCtx);
    await handle.completed;

    const llmLine = logs.find((line) => line.startsWith("[llm]"));
    expect(llmLine).toBeDefined();
    expect(llmLine).not.toContain("sk-1234567890abcdef1234567890abcdef");
    expect(llmLine).toContain("[REDACTED:openai-key]");
  });
});

describe("P2-A: ModelProvider.stream is optional", () => {
  it("TC-P2A-01: provider without stream uses generate (non-streaming branch)", async () => {
    let generateCalls = 0;
    const nonStreamingModel: ModelProvider = {
      provider: "fake-nonstream",
      model: "fake-nonstream" as ModelId,
      contextLimit: undefined,
      capabilities: { streaming: false, toolCalling: false, imageInput: false, thinking: false, structuredOutput: false },
      generate: async () => {
        generateCalls++;
        return { content: "done without streaming", provider: "fake-nonstream" };
      },
    };
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model: nonStreamingModel, store, tools: [], maxSteps: 1 });

    const handle = kernel.run("hello", testCtx);
    await handle.completed;
    const events = await store.list(handle.runId);

    expect(generateCalls).toBe(1);
    expect(findEvent(events, "run.completed")?.data.status).toBe("succeeded");
  });

  it("TC-P2A-02: provider with stream uses the streaming branch", async () => {
    let generateCalls = 0;
    let streamCalls = 0;
    const streamingModel: ModelProvider = {
      provider: "fake-stream",
      model: "fake-stream" as ModelId,
      contextLimit: undefined,
      capabilities: { streaming: true, toolCalling: false, imageInput: false, thinking: false, structuredOutput: false },
      async *stream() {
        streamCalls++;
        yield { type: "text", content: "streamed reply" };
        yield { type: "done" };
      },
      generate: async () => {
        generateCalls++;
        return { content: "generated", provider: "fake-stream" };
      },
    };
    const store = new FakeRunEventStore();
    const kernel = new AgentKernel({ model: streamingModel, store, tools: [], maxSteps: 1 });

    const handle = kernel.run("hello", testCtx);
    await handle.completed;
    const events = await store.list(handle.runId);

    expect(streamCalls).toBe(1);
    expect(generateCalls).toBe(0);
    expect(findEvent(events, "run.completed")?.data.status).toBe("succeeded");
  });
});

/**
 * FakeRunEventStore extended with an `appendTransactional` that records the
 * atomic event+session write (RV-36) while delegating everything else.
 */
class AtomicAwareStore extends FakeRunEventStore {
  transactionalCalls = 0;
  lastTransactionalSessionId: string | undefined;
  lastTransactionalUpdates: Record<string, unknown> | undefined;

  async appendTransactional(
    event: RunEvent,
    sessionUpdate?: { sessionId: string; updates: Record<string, unknown> },
  ): Promise<void> {
    this.transactionalCalls++;
    this.lastTransactionalSessionId = sessionUpdate?.sessionId;
    this.lastTransactionalUpdates = sessionUpdate?.updates;
    await this.append(event);
  }
}
