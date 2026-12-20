import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileCheckpointer } from "../src/state/file-checkpointer.js";
import { createSnapshot } from "../src/state/checkpoint.js";
import { runCheckpointerConformance } from "./helpers/conformance.js";
import type { GraphConfig } from "../src/state/checkpoint.js";

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "vnt-file-cp-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const cfg: GraphConfig = { threadId: "thread_A", checkpointNs: "" };

describe("FileCheckpointer (durable local adapter)", () => {
  it("persists snapshots across instances", async () => {
    await new FileCheckpointer(dir).put(
      cfg,
      createSnapshot(cfg, { a: 1 }, { next: ["n1"] }),
    );

    const tuple = await new FileCheckpointer(dir).getTuple(cfg);
    expect(tuple?.values).toEqual({ a: 1 });
    expect(tuple?.next).toEqual(["n1"]);
  });

  it("getTuple honors an explicit checkpointId", async () => {
    const cp = new FileCheckpointer(dir);
    const c: GraphConfig = { threadId: "thread_B", checkpointNs: "" };
    const target = { ...c, checkpointId: "cp_target" };
    await cp.put(c, { ...createSnapshot(c, { i: 1 }, { createdAt: "2026-01-01T00:00:00Z" }), config: target });
    await cp.put(c, createSnapshot(c, { i: 2 }, { createdAt: "2026-01-02T00:00:00Z" }));

    expect((await cp.getTuple(target))?.values).toEqual({ i: 1 });
    expect((await cp.getTuple(c))?.values).toEqual({ i: 2 });
    expect(await cp.getTuple({ ...c, checkpointId: "missing" })).toBeNull();
  });

  it("persists and clears pending writes", async () => {
    const cp = new FileCheckpointer(dir);
    const c: GraphConfig = { threadId: "thread_C", checkpointNs: "" };
    await cp.putWrites(c, [["node1", { x: 1 }], ["node2", { y: 2 }]]);

    expect(await cp.getWrites(c)).toHaveLength(2);
    await cp.clearWrites(c, "node1");
    expect((await new FileCheckpointer(dir).getWrites(c))).toEqual([["node2", { y: 2 }]]);
    await cp.clearWrites(c);
    expect(await cp.getWrites(c)).toEqual([]);
  });

  it("passes the public checkpointer conformance suite", async () => {
    const results = await runCheckpointerConformance({
      make: () => new FileCheckpointer(dir),
      persistent: true,
    });
    expect(results.filter((r) => !r.ok).map((r) => `${r.name}: ${r.error}`)).toEqual([]);
  });

  it("lists newest first and deletes a thread", async () => {
    const cp = new FileCheckpointer(dir);
    const c: GraphConfig = { threadId: "thread_D", checkpointNs: "" };
    await cp.put(c, createSnapshot(c, { i: 1 }, { createdAt: "2026-01-01T00:00:00Z" }));
    await cp.put(c, createSnapshot(c, { i: 2 }, { createdAt: "2026-01-02T00:00:00Z" }));

    expect((await cp.list("thread_D")).map((s) => s.values.i)).toEqual([2, 1]);
    await cp.delete(c);
    expect(await cp.getTuple(c)).toBeNull();
  });
});
