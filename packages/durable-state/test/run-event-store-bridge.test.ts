import { describe, expect, it, vi } from "vitest";
import type { RunEventStore } from "@vinhnt-sdk/schema";
import { withCheckpointer } from "../src/bridge/run-event-store.js";
import { MemoryCheckpointer } from "../src/state/checkpoint.js";

function makeBase(overrides: Partial<RunEventStore> = {}): RunEventStore {
  return {
    getNextSequence: vi.fn(async () => 5),
    saveSnapshot: vi.fn(async () => {}),
    getSnapshot: vi.fn(async () => null),
    getSnapshotAfterSequence: vi.fn(async () => null),
    ...overrides,
  } as unknown as RunEventStore;
}

describe("withCheckpointer (kernel store ↔ durable-state)", () => {
  it("persists snapshots through the checkpointer and reads them back", async () => {
    const base = makeBase();
    const store = withCheckpointer(base, new MemoryCheckpointer());

    await store.saveSnapshot("run_1", { step: 3, finalOutput: "hi" });

    const snapshot = await store.getSnapshot("run_1");
    expect(snapshot?.runId).toBe("run_1");
    expect(snapshot?.sequence).toBe(5);
    expect(snapshot?.state).toEqual({ step: 3, finalOutput: "hi" });
    // The wrapped store is not asked to save when the bridge handles it.
    expect(base.saveSnapshot).not.toHaveBeenCalled();
  });

  it("filters getSnapshotAfterSequence by stored sequence", async () => {
    const store = withCheckpointer(makeBase(), new MemoryCheckpointer());
    await store.saveSnapshot("run_2", { step: 1 });

    expect(await store.getSnapshotAfterSequence("run_2", 4)).not.toBeNull();
    expect(await store.getSnapshotAfterSequence("run_2", 5)).toBeNull();
  });

  it("falls back to the wrapped store for runs without a durable checkpoint", async () => {
    const legacy = {
      runId: "legacy",
      sequence: 2,
      state: { old: true },
      occurredAt: "2026-01-01T00:00:00Z",
    };
    const base = makeBase({ getSnapshot: vi.fn(async () => legacy) });
    const store = withCheckpointer(base, new MemoryCheckpointer());

    expect((await store.getSnapshot("legacy"))?.state).toEqual({ old: true });
  });

  it("delegates non-snapshot methods to the wrapped store", async () => {
    const append = vi.fn(async () => {});
    const base = makeBase({ append } as Partial<RunEventStore>);
    const store = withCheckpointer(base, new MemoryCheckpointer());

    await store.append({} as never);
    expect(append).toHaveBeenCalledOnce();
  });
});
