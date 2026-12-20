import type { RunEventSnapshot, RunEventStore } from "@vinhnt-sdk/schema";
import type { Checkpointer, GraphConfig } from "../state/checkpoint.js";
import { createSnapshot } from "../state/checkpoint.js";

export interface CheckpointerRunEventStoreOptions {
  /** Checkpoint namespace used for run snapshots (default: "run-snapshot"). */
  readonly checkpointNs?: string;
}

/**
 * Bridge a kernel's {@link RunEventStore} snapshot methods onto a
 * {@link Checkpointer}.
 *
 * This is the DI seam between `core` and `durable-state` without core
 * depending on durable-state: the application passes
 * `withCheckpointer(runEventStore, checkpointer)` as the kernel store. Event
 * methods still go to the original store; snapshots are checkpointed (and can
 * therefore be listed, resumed and forked).
 *
 * Reads fall back to the wrapped store when no durable checkpoint exists yet
 * (e.g. runs recorded before the bridge was enabled).
 */
export function withCheckpointer(
  base: RunEventStore,
  checkpointer: Checkpointer,
  options: CheckpointerRunEventStoreOptions = {},
): RunEventStore {
  const configFor = (runId: string): GraphConfig => ({
    threadId: runId,
    checkpointNs: options.checkpointNs ?? "run-snapshot",
  });

  const readDurable = async (runId: string): Promise<RunEventSnapshot | null> => {
    const tuple = await checkpointer.getTuple(configFor(runId));
    if (tuple === null) return null;
    const sequence = Number(tuple.metadata.sequence ?? 0);
    return {
      runId,
      sequence: Number.isFinite(sequence) ? sequence : 0,
      state: tuple.values as Record<string, unknown>,
      occurredAt: tuple.createdAt,
    };
  };

  const read = async (runId: string): Promise<RunEventSnapshot | null> => {
    const durable = await readDurable(runId);
    if (durable !== null) return durable;
    return base.getSnapshot(runId);
  };

  const save = async (
    runId: string,
    state: Record<string, unknown>,
  ): Promise<void> => {
    const sequence = await base.getNextSequence(runId).catch(() => 0);
    const config = configFor(runId);
    await checkpointer.put(
      config,
      createSnapshot(config, state, {
        metadata: { source: "run-event-bridge", sequence },
        createdAt: new Date().toISOString(),
      }),
    );
  };

  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "saveSnapshot") return save;
      if (prop === "getSnapshot") return read;
      if (prop === "getSnapshotAfterSequence") {
        return async (runId: string, sequence: number) => {
          const snapshot = await read(runId);
          return snapshot !== null && snapshot.sequence > sequence
            ? snapshot
            : null;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
