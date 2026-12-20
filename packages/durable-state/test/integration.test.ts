/**
 * TC32 — Integration: time-travel resume from checkpointId.
 *
 * Covers: full graph run → checkpoint → getTuple(checkpointId) → resume with
 * Command → state preserved across resume, proving durable time-travel works.
 */

import { describe, it, expect } from "vitest";
import {
  StateGraphBuilder,
  StateGraphExecutor,
  createChannel,
  createChannelWithReducer,
  overwriteReducer,
  createMemoryCheckpointer,
  Command,
  interrupt,
} from "../src/index.js";
import type { GraphConfig } from "../src/state/checkpoint.js";

describe("TC32_integration_time_travel_resume", () => {
  it("TC32_01_resume_from_checkpoint_preserves_state", async () => {
    const builder = new StateGraphBuilder("tt-graph", "Time Travel Graph");
    builder.addChannel("counter", createChannelWithReducer("counter", overwriteReducer<number>(), 0));
    builder.addChannel("log", createChannelWithReducer<string[]>("log", (cur, delta) => [...cur, ...delta], []));
    const def = builder.build();
    const cp = createMemoryCheckpointer();
    const executor = new StateGraphExecutor(def, cp);

    const config: GraphConfig = { threadId: "tt-session", checkpointNs: "" };

    // Step 1: run node "a" → counter=1, log=["a"], goto "b"
    executor.addNode("a", async () => ({
      update: { counter: 1, log: ["a"] },
      goto: "b",
    }));
    // Step 2: run node "b" → counter=2, log=["a","b"] (stop here)
    executor.addNode("b", async (state) => ({
      update: {
        counter: (state.counter as number) + 1,
        log: ["b"],
      },
    }));

    const first = await executor.run("a", config);
    expect(first.completed).toBe(true);
    expect(first.snapshot.values).toEqual({ counter: 2, log: ["a", "b"] });

    // Grab the latest checkpoint id
    const history = await cp.list("tt-session");
    expect(history.length).toBeGreaterThanOrEqual(2);
    const latest = history[0];
    expect(latest).not.toBeUndefined();
    const checkpointId = latest!.config.checkpointId;

    // Step 3: resume from that checkpoint — state should be counter=2
    const resumed = await executor.resume(
      { ...config, ...(checkpointId !== undefined ? { checkpointId } : {}) },
      Command.update({ counter: 10 }),
    );
    expect(resumed.completed).toBe(true);
    expect(resumed.snapshot.values).toEqual({ counter: 10, log: ["a", "b"] });
  });

  it("TC32_02 resume delivers Command.resume to the interrupted node", async () => {
    const builder = new StateGraphBuilder("resume-graph", "Resume Graph");
    builder.addChannel("answer", createChannel("answer", ""));
    const def = builder.build();
    const cp = createMemoryCheckpointer();
    const executor = new StateGraphExecutor(def, cp);
    const config: GraphConfig = { threadId: "resume-session", checkpointNs: "" };

    let calls = 0;
    executor.addNode("approval", async () => {
      calls++;
      const approved = interrupt<string>("Approve?", { interruptId: "i-1" });
      return { answer: approved };
    });

    const first = await executor.run("approval", config);
    expect(first.completed).toBe(false);
    expect(first.interrupt?.value).toBe("Approve?");
    expect(calls).toBe(1);

    const resumed = await executor.resume(config, Command.resume("yes"));
    expect(calls).toBe(2);
    expect(resumed.completed).toBe(true);
    expect(resumed.snapshot.values.answer).toBe("yes");
  });

  it("TC32_03 fork creates an independent branch from a checkpoint", async () => {
    const builder = new StateGraphBuilder("fork-graph", "Fork Graph");
    builder.addChannel("counter", createChannelWithReducer("counter", overwriteReducer<number>(), 0));
    const def = builder.build();
    const cp = createMemoryCheckpointer();
    const executor = new StateGraphExecutor(def, cp);
    const config: GraphConfig = { threadId: "fork-source", checkpointNs: "" };
    executor.addNode("inc", async (state) => ({ counter: (state.counter as number) + 1 }));

    const first = await executor.run("inc", config);
    expect(first.snapshot.values.counter).toBe(1);
    const checkpointId = first.snapshot.config.checkpointId!;

    const forked = await executor.fork(config, checkpointId, "fork-target");
    expect(forked.config.threadId).toBe("fork-target");
    expect(forked.metadata.forkedFrom).toBe(checkpointId);
    expect((await cp.getTuple({ threadId: "fork-target", checkpointNs: "" }))?.values).toEqual(first.snapshot.values);
    // Source thread is untouched.
    expect((await cp.getTuple(config))?.values).toEqual(first.snapshot.values);
  });

  it("TC32_04 replays a pending write that is newer than the last checkpoint", async () => {
    const builder = new StateGraphBuilder("write-graph", "Write Graph");
    builder.addChannel("counter", createChannelWithReducer("counter", overwriteReducer<number>(), 0));
    const def = builder.build();
    const cp = createMemoryCheckpointer();
    const executor = new StateGraphExecutor(def, cp);
    const config: GraphConfig = { threadId: "write-session", checkpointNs: "" };
    executor.addNode("a", async () => ({ counter: 1 }));

    await executor.run("a", config);
    await cp.putWrites(config, [["a", { at: Date.now() + 1000, result: { counter: 42 } }]]);

    const resumed = await executor.resume(config, Command.update({}));
    expect(resumed.snapshot.values.counter).toBe(42);
    expect(await cp.getWrites(config)).toEqual([]);
  });

  it("TC32_05 drops a pending write already covered by a snapshot", async () => {
    const builder = new StateGraphBuilder("write-old-graph", "Write Old Graph");
    builder.addChannel("counter", createChannelWithReducer("counter", overwriteReducer<number>(), 0));
    const def = builder.build();
    const cp = createMemoryCheckpointer();
    const executor = new StateGraphExecutor(def, cp);
    const config: GraphConfig = { threadId: "write-old-session", checkpointNs: "" };
    executor.addNode("a", async () => ({ counter: 1 }));

    await executor.run("a", config);
    await cp.putWrites(config, [["a", { at: Date.now() - 60_000, result: { counter: 99 } }]]);

    const resumed = await executor.resume(config, Command.update({}));
    expect(resumed.snapshot.values.counter).toBe(1);
  });
});
