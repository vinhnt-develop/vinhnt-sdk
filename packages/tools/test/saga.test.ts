import { describe, expect, it, vi } from "vitest";
import { ToolSaga, type SagaEntry } from "../src/saga.js";

const entry = (toolId: string, step: number): SagaEntry => ({
  toolId,
  toolName: toolId,
  input: {},
  output: {},
  timestamp: Date.now(),
  step,
});

describe("ToolSaga", () => {
  it("rolls back compensations in reverse order within a step", async () => {
    const order: string[] = [];
    const saga = new ToolSaga();
    saga.record(entry("a", 1));
    saga.record(entry("b", 1));
    saga.registerCompensation("a", { entry: entry("a", 1), compensate: async () => { order.push("a"); } });
    saga.registerCompensation("b", { entry: entry("b", 1), compensate: async () => { order.push("b"); } });

    const report = await saga.rollbackStep(1);
    expect(order).toEqual(["b", "a"]);
    expect(report.rolledBack).toBe(2);
    expect(report.failures).toEqual([]);
  });

  it("rolls back all steps newest first", async () => {
    const order: number[] = [];
    const saga = new ToolSaga();
    for (const step of [1, 2, 3]) {
      saga.record(entry(`t${step}`, step));
      saga.registerCompensation(`t${step}`, {
        entry: entry(`t${step}`, step),
        compensate: async () => { order.push(step); },
      });
    }

    await saga.rollbackAll();
    expect(order).toEqual([3, 2, 1]);
  });

  it("reports compensation failures instead of swallowing them", async () => {
    const ok = vi.fn(async () => {});
    const bad = vi.fn(async () => { throw new Error("boom"); });
    const saga = new ToolSaga();
    saga.record(entry("ok", 1));
    saga.record(entry("bad", 1));
    saga.registerCompensation("ok", { entry: entry("ok", 1), compensate: ok });
    saga.registerCompensation("bad", { entry: entry("bad", 1), compensate: bad });

    const report = await saga.rollbackStep(1);
    expect(ok).toHaveBeenCalledOnce();
    expect(bad).toHaveBeenCalledTimes(2); // one retry
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]!.toolId).toBe("bad");
    expect(report.failures[0]!.error.message).toBe("boom");
  });

  it("patches a recorded entry in place", () => {
    const saga = new ToolSaga();
    saga.record(entry("a", 1));
    saga.updateEntry("a", { output: { done: true } });
    expect(saga.getEntries(1)[0]!.output).toEqual({ done: true });
  });

  it("is idempotent for an already rolled-back tool", async () => {
    const compensate = vi.fn(async () => {});
    const saga = new ToolSaga();
    saga.record(entry("a", 1));
    saga.registerCompensation("a", { entry: entry("a", 1), compensate });

    await saga.rollbackStep(1);
    await saga.rollbackAll();
    expect(compensate).toHaveBeenCalledOnce();
  });
});
