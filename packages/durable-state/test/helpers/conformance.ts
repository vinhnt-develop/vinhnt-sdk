import type { Checkpointer, GraphConfig, StateSnapshot } from "../../src/state/checkpoint.js";
import { createSnapshot } from "../../src/state/checkpoint.js";

export interface CheckpointerConformanceOptions {
  /** Create a fresh handle to the adapter under test. */
  make: () => Checkpointer | Promise<Checkpointer>;
  /** True when two handles share the same backing store (DB/file). */
  persistent?: boolean;
  /** Unique prefix so checks never collide with existing data. */
  prefix?: string;
}

export interface ConformanceResult {
  name: string;
  ok: boolean;
  error?: string;
}

const cfg = (threadId: string): GraphConfig => ({ threadId, checkpointNs: "" });

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function snapshot(config: GraphConfig, values: Record<string, unknown>, createdAt?: string): StateSnapshot {
  return createSnapshot(config, values, createdAt ? { createdAt } : {});
}

/**
 * Run the checkpoint adapter contract against an implementation.
 *
 * Usage from an application:
 * ```ts
 * import { runCheckpointerConformance } from "@vinhnt-sdk/durable-state/testing";
 * import { SqliteCheckpointer } from "./sqlite-checkpointer.js";
 *
 * const results = await runCheckpointerConformance({
 *   make: () => new SqliteCheckpointer(db),
 *   persistent: true,
 * });
 * for (const r of results) if (!r.ok) throw new Error(`${r.name}: ${r.error}`);
 * ```
 */
export async function runCheckpointerConformance(
  options: CheckpointerConformanceOptions,
): Promise<ConformanceResult[]> {
  const prefix = options.prefix ?? `conf_${Date.now().toString(36)}`;
  const results: ConformanceResult[] = [];

  const check = async (name: string, fn: () => Promise<void>): Promise<void> => {
    try {
      await fn();
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  await check("put + getTuple returns the latest snapshot", async () => {
    const cp = await options.make();
    const c = cfg(`${prefix}_latest`);
    await cp.put(c, snapshot(c, { i: 1 }));
    await cp.put(c, snapshot(c, { i: 2 }));
    const tuple = await cp.getTuple(c);
    assert(tuple !== null, "expected a snapshot");
    assert(tuple!.values.i === 2, `expected i=2, got ${String(tuple!.values.i)}`);
  });

  await check("getTuple honors checkpointId", async () => {
    const cp = await options.make();
    const c = cfg(`${prefix}_by_id`);
    await cp.put(c, snapshot(c, { i: 1 }, "2026-01-01T00:00:00Z"));
    await cp.put(c, snapshot(c, { i: 2 }, "2026-01-02T00:00:00Z"));
    // Read the stored copy: put() may assign a checkpointId without mutating
    // the caller's object.
    const storedFirst = (await cp.list(c.threadId)).find((s) => s.values.i === 1);
    const id = storedFirst?.config.checkpointId;
    assert(id !== undefined, "first snapshot must carry a checkpointId");
    const tuple = await cp.getTuple({ ...c, checkpointId: id });
    assert(tuple?.values.i === 1, `expected i=1, got ${String(tuple?.values.i)}`);
    const missing = await cp.getTuple({ ...c, checkpointId: "cp_missing" });
    assert(missing === null, "unknown checkpointId must return null");
  });

  await check("getTuple on an empty thread returns null", async () => {
    const cp = await options.make();
    assert((await cp.getTuple(cfg(`${prefix}_empty`))) === null, "expected null");
  });

  await check("list is newest-first and thread-scoped", async () => {
    const cp = await options.make();
    const c = cfg(`${prefix}_list`);
    await cp.put(c, snapshot(c, { i: 1 }, "2026-01-01T00:00:00Z"));
    await cp.put(c, snapshot(c, { i: 2 }, "2026-01-02T00:00:00Z"));
    const other = cfg(`${prefix}_list_other`);
    await cp.put(other, snapshot(other, { i: 9 }));
    const list = await cp.list(c.threadId);
    assert(list.length === 2, `expected 2 snapshots, got ${list.length}`);
    assert(list[0]!.values.i === 2 && list[1]!.values.i === 1, "expected newest first");
  });

  await check("pending writes round-trip and clear per node", async () => {
    const cp = await options.make();
    const c = cfg(`${prefix}_writes`);
    await cp.putWrites(c, [["n1", { x: 1 }], ["n2", { y: 2 }]]);
    assert((await cp.getWrites?.(c))?.length === 2, "expected 2 writes");
    await cp.clearWrites?.(c, "n1");
    const left = await cp.getWrites?.(c);
    assert(left?.length === 1 && left[0]![0] === "n2", "expected only n2");
    await cp.clearWrites?.(c);
    assert((await cp.getWrites?.(c))?.length === 0, "expected no writes");
  });

  await check("delete removes the thread", async () => {
    const cp = await options.make();
    const c = cfg(`${prefix}_delete`);
    await cp.put(c, snapshot(c, { i: 1 }));
    await cp.delete?.(c);
    assert((await cp.getTuple(c)) === null, "expected null after delete");
  });

  if (options.persistent) {
    await check("data survives a new adapter instance", async () => {
      const writer = await options.make();
      const c = cfg(`${prefix}_persist`);
      await writer.put(c, snapshot(c, { i: 7 }));
      await writer.putWrites?.(c, [["n1", "w"]]);
      const reader = await options.make();
      assert((await reader.getTuple(c))?.values.i === 7, "snapshot not persisted");
      assert((await reader.getWrites?.(c))?.length === 1, "writes not persisted");
    });
  }

  return results;
}
