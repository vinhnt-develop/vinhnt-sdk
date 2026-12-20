import { randomUUID } from "node:crypto";
import type { Checkpointer, GraphConfig, StateSnapshot } from "./checkpoint.js";

/** Raw per-thread record a storage adapter must persist. */
export interface CheckpointThreadRecord {
  snapshots: StateSnapshot[];
  writes: Array<[string, unknown]>;
}

/**
 * Base class for storage-backed checkpointers.
 *
 * vinhnt-sdk is storage-neutral on purpose (same philosophy as shipping a
 * single OpenAI-compatible provider example): the SDK owns the checkpoint
 * semantics, the application owns its database. Implement the three storage
 * primitives below on top of SQLite/Postgres/Redis/whatever and inherit:
 *
 * - newest-first, checkpointId-aware history
 * - pending writes (`putWrites` / `getWrites` / `clearWrites`)
 * - thread deletion
 *
 * Run `runCheckpointerConformance()` from `@vinhnt-sdk/durable-state/testing`
 * against your adapter before trusting it in production.
 */
export abstract class BaseCheckpointer implements Checkpointer {
  /** Load everything persisted for one thread + namespace. */
  protected abstract readThread(config: GraphConfig): Promise<CheckpointThreadRecord>;

  /** Persist the complete record for one thread + namespace. */
  protected abstract writeThread(
    config: GraphConfig,
    record: CheckpointThreadRecord,
  ): Promise<void>;

  /**
   * Enumerate the records of a thread across namespaces. The default only
   * checks the root namespace; override when the store can list them.
   */
  protected async listThreads(
    threadId: string,
  ): Promise<readonly CheckpointThreadRecord[]> {
    const record = await this.readThread({ threadId, checkpointNs: "" });
    return record.snapshots.length > 0 || record.writes.length > 0
      ? [record]
      : [];
  }

  async put(config: GraphConfig, snapshot: StateSnapshot): Promise<void> {
    // Every stored checkpoint must be addressable (time-travel/resume).
    const ensured = snapshot.config.checkpointId
      ? snapshot
      : { ...snapshot, config: { ...snapshot.config, checkpointId: `cp_${randomUUID()}` } };
    const record = await this.readThread(config);
    record.snapshots.push(ensured);
    await this.writeThread(config, record);
  }

  async putWrites(
    config: GraphConfig,
    writes: readonly [string, unknown][],
  ): Promise<void> {
    const record = await this.readThread(config);
    record.writes.push(...writes);
    await this.writeThread(config, record);
  }

  async getWrites(config: GraphConfig): Promise<readonly [string, unknown][]> {
    return (await this.readThread(config)).writes;
  }

  async clearWrites(config: GraphConfig, nodeId?: string): Promise<void> {
    const record = await this.readThread(config);
    record.writes =
      nodeId === undefined ? [] : record.writes.filter(([id]) => id !== nodeId);
    await this.writeThread(config, record);
  }

  async getTuple(config: GraphConfig): Promise<StateSnapshot | null> {
    const { snapshots } = await this.readThread(config);
    if (snapshots.length === 0) return null;
    if (config.checkpointId !== undefined && config.checkpointId.length > 0) {
      for (let i = snapshots.length - 1; i >= 0; i--) {
        if (snapshots[i]!.config.checkpointId === config.checkpointId) {
          return snapshots[i]!;
        }
      }
      return null;
    }
    return snapshots[snapshots.length - 1] ?? null;
  }

  async list(threadId: string): Promise<readonly StateSnapshot[]> {
    const records = await this.listThreads(threadId);
    return records
      .flatMap((record) => record.snapshots)
      .map((snapshot, index) => ({ snapshot, index }))
      .sort(
        (a, b) =>
          b.snapshot.createdAt.localeCompare(a.snapshot.createdAt) ||
          b.index - a.index,
      )
      .map(({ snapshot }) => snapshot);
  }

  /** Empty the thread record. Override when the store can delete physically. */
  async delete(config: GraphConfig): Promise<void> {
    await this.writeThread(config, { snapshots: [], writes: [] });
  }
}
