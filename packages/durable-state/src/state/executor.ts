import type { StateGraphDefinition, StateValues, PartialState } from "./graph-state.js";
import type {
  GraphConfig,
  StateSnapshot,
  Checkpointer,
  PendingTask,
  InterruptRecord,
} from "./checkpoint.js";
import { runWithResumeValue, type Command } from "./interrupt.js";
import {
  DurableStateError,
  CheckpointError,
  GraphInterrupt,
} from "../errors.js";
import { isOverwrite } from "./channel.js";

/**
 * Result of a graph execution step.
 */
export interface StepResult {
  readonly snapshot: StateSnapshot;
  readonly completed: boolean;
  readonly output?: unknown;
  readonly interrupt?: InterruptRecord;
}

/**
 * Node function type — receives current state and returns a partial delta
 * (or a Command for control flow).
 */
export type GraphNode = (
  state: StateValues,
  config: GraphConfig,
) => PartialState | Command | Promise<PartialState | Command>;

/**
 * Graph executor — drives a compiled StateGraphDefinition node by node,
 * applying deltas via reducers and checkpointing at super-step boundaries.
 */
export class StateGraphExecutor {
  private readonly definition: StateGraphDefinition;
  private readonly checkpointer: Checkpointer;
  private readonly nodes = new Map<string, GraphNode>();

  constructor(definition: StateGraphDefinition, checkpointer: Checkpointer) {
    this.definition = definition;
    this.checkpointer = checkpointer;
  }

  /** Register a node implementation by id. */
  addNode(nodeId: string, node: GraphNode): this {
    this.nodes.set(nodeId, node);
    return this;
  }

  /** Run the graph from the beginning (or from checkpointId if provided). */
  async run(
    entryNode: string,
    config: GraphConfig,
  ): Promise<StepResult> {
    let current: StateValues;
    let next: string[];
    let parentConfig: GraphConfig | null = null;

    const checkpointId = config.checkpointId;
    if (checkpointId !== undefined && checkpointId.length > 0) {
      const existing = await this.checkpointer.getTuple(config);
      if (existing === null) {
        throw new CheckpointError(
          `Checkpoint not found: ${checkpointId}`,
          { threadId: config.threadId, checkpointId },
        );
      }
      current = await this.consumePendingWrites(config, { ...existing.values });
      next = [...existing.next];
      parentConfig = existing.config;
      // Branch from that checkpoint: new snapshots get NEW ids, otherwise the
      // resumed branch overwrites the original checkpoint in history.
      config = { ...config, checkpointId: undefined };
    } else {
      current = this.initialState();
      next = [entryNode];
    }

    const tasks: PendingTask[] = [];
    let output: unknown;
    let completed = false;
    let interrupt: InterruptRecord | undefined;

    if (next.length === 0) {
      completed = true;
      const finalSnapshot = this.ensureCheckpointId(
        this.makeSnapshot(config, current, next, config, []),
        config,
      );
      await this.checkpointer.put(config, finalSnapshot);
      return { snapshot: finalSnapshot, completed };
    }

    while (next.length > 0) {
      const nodeId = next[0]!;
      next = next.slice(1);

      const node = this.nodes.get(nodeId);
      if (node === undefined) {
        throw new DurableStateError(
          "NODE_NOT_FOUND",
          `Node "${nodeId}" not registered in graph executor`,
          {
            context: { nodeId, graphId: this.definition.id },
          },
        );
      }

      // Include the node being executed: if the process dies mid-node, resume
      // must retry it (the pre-checkpoint is the recovery point).
      const preSnapshot = this.ensureCheckpointId(
        this.makeSnapshot(config, current, [nodeId, ...next], parentConfig, tasks),
        config,
      );
      await this.checkpointer.put(config, preSnapshot);

      try {
        const result = await node(current, config);

        if (this.isCommandLike(result)) {
          if (result.resume !== undefined) {
            if (result.update !== undefined) {
              current = this.applyDelta(current, result.update);
            }
            completed = next.length === 0;
            output = result.resume;
            continue;
          }
          if (result.goto !== undefined) {
            next = [result.goto, ...next];
            if (result.update !== undefined) {
              current = this.applyDelta(current, result.update);
            }
            completed = next.length === 0;
            continue;
          }
          if (result.update !== undefined) {
            current = this.applyDelta(current, result.update);
            completed = next.length === 0;
          }
          continue;
        }

        // Pending write BEFORE applying: if the process dies before the
        // post-snapshot lands, resume can replay this node's result.
        await this.checkpointer.putWrites?.(config, [[nodeId, { at: Date.now(), result }]]);
        current = this.applyDelta(current, result);

        const postSnapshot = this.ensureCheckpointId(
          this.makeSnapshot(config, current, next, preSnapshot.config, tasks),
          config,
        );
        await this.checkpointer.put(config, postSnapshot);
        await this.checkpointer.clearWrites?.(config, nodeId);

        completed = next.length === 0;
        output = result;
      } catch (err) {
        if (err instanceof GraphInterrupt) {
          interrupt = {
            id: err.interruptId,
            value: err.interruptValue,
            resumed: false,
          };
          tasks.push({
            id: err.interruptId,
            name: nodeId,
            interrupts: [{ id: err.interruptId, value: err.interruptValue, resumed: false }],
            state: current,
          });
          completed = false;
          break;
        }
        throw err;
      }
    }

    const finalSnapshot = this.ensureCheckpointId(
      this.makeSnapshot(config, current, next, config, tasks),
      config,
    );
    await this.checkpointer.put(config, finalSnapshot);

    return {
      snapshot: finalSnapshot,
      completed,
      ...(output !== undefined ? { output } : {}),
      ...(interrupt !== undefined ? { interrupt } : {}),
    };
  }

  /** Resume from an interrupt with a Command value. */
  async resume(
    config: GraphConfig,
    command: Command,
  ): Promise<StepResult> {
    const existing = await this.checkpointer.getTuple(config);
    if (existing === null) {
      throw new CheckpointError(
        `No checkpoint to resume from for thread ${config.threadId}`,
        { threadId: config.threadId },
      );
    }

    let current = await this.consumePendingWrites(config, { ...existing.values });
    let next = [...existing.next];
    // Resume creates a new branch: never reuse the source checkpointId.
    config = { ...config, checkpointId: undefined };

    if (command.update !== undefined) {
      current = this.applyDelta(current, command.update);
    }

    // Keep the interrupts un-resumed until the node that raised them actually
    // runs again and consumes the resume value.
    let tasks: PendingTask[] = existing.tasks.map((t) => ({
      ...t,
      interrupts: t.interrupts.map((i) => ({ ...i })),
    }));

    const pendingTask = tasks.find((t) => t.interrupts.some((i) => !i.resumed));
    if (command.resume !== undefined && pendingTask !== undefined) {
      // Re-run the interrupted node so interrupt() can return the resume value.
      next = [pendingTask.name, ...next];
    }

    let output: unknown;
    let completed = next.length === 0;
    let interrupt: InterruptRecord | undefined;

    while (next.length > 0) {
      const nodeId = next[0]!;
      next = next.slice(1);

      const node = this.nodes.get(nodeId);
      if (node === undefined) {
        throw new DurableStateError(
          "NODE_NOT_FOUND",
          `Node "${nodeId}" not registered in graph executor`,
          {
            context: { nodeId, graphId: this.definition.id },
          },
        );
      }

      const preSnapshot = this.ensureCheckpointId(
        this.makeSnapshot(config, current, [nodeId, ...next], existing.config, tasks),
        config,
      );
      await this.checkpointer.put(config, preSnapshot);

      const resumeTarget = pendingTask?.name === nodeId
        ? pendingTask.interrupts.find((i) => !i.resumed)
        : undefined;

      try {
        const result = resumeTarget !== undefined && command.resume !== undefined
          ? await runWithResumeValue(
              {
                ...(resumeTarget.id !== undefined ? { interruptId: resumeTarget.id } : {}),
                value: command.resume,
              },
              () => node(current, config),
            )
          : await node(current, config);

        if (resumeTarget !== undefined && pendingTask !== undefined) {
          tasks = tasks.map((t) => t.id === pendingTask.id
            ? { ...t, interrupts: t.interrupts.map((i) => i.id === resumeTarget.id ? { ...i, resumed: true } : i) }
            : t);
        }

        if (this.isCommandLike(result)) {
          if (result.resume !== undefined) {
            if (result.update !== undefined) {
              current = this.applyDelta(current, result.update);
            }
            completed = next.length === 0;
            output = result.resume;
            continue;
          }
          if (result.goto !== undefined) {
            next = [result.goto, ...next];
            if (result.update !== undefined) {
              current = this.applyDelta(current, result.update);
            }
            completed = next.length === 0;
            continue;
          }
          if (result.update !== undefined) {
            current = this.applyDelta(current, result.update);
            completed = next.length === 0;
          }
          continue;
        }

        // Pending write BEFORE applying: if the process dies before the
        // post-snapshot lands, resume can replay this node's result.
        await this.checkpointer.putWrites?.(config, [[nodeId, { at: Date.now(), result }]]);
        current = this.applyDelta(current, result);

        const postSnapshot = this.ensureCheckpointId(
          this.makeSnapshot(config, current, next, preSnapshot.config, tasks),
          config,
        );
        await this.checkpointer.put(config, postSnapshot);
        await this.checkpointer.clearWrites?.(config, nodeId);

        completed = next.length === 0;
        output = result;
      } catch (err) {
        if (err instanceof GraphInterrupt) {
          interrupt = {
            id: err.interruptId,
            value: err.interruptValue,
            resumed: false,
          };
          tasks.push({
            id: err.interruptId,
            name: nodeId,
            interrupts: [{ id: err.interruptId, value: err.interruptValue, resumed: false }],
            state: current,
          });
          break;
        }
        throw err;
      }
    }

    const finalSnapshot = this.ensureCheckpointId(
      this.makeSnapshot(config, current, next, config, tasks),
      config,
    );
    await this.checkpointer.put(config, finalSnapshot);

    return {
      snapshot: finalSnapshot,
      completed,
      ...(output !== undefined ? { output } : {}),
      ...(interrupt !== undefined ? { interrupt } : {}),
    };
  }

  /** List all snapshots for a thread (time-travel history). */
  async history(threadId: string, checkpointNs?: string): Promise<readonly StateSnapshot[]> {
    const all = await this.checkpointer.list(threadId);
    if (checkpointNs === undefined) return all;
    return all.filter((s) => (s.config.checkpointNs ?? "") === checkpointNs);
  }

  /**
   * Fork a new thread from an existing checkpoint (time-travel branch).
   * The source thread is untouched; the returned snapshot is the first
   * checkpoint of `newThreadId`.
   */
  async fork(
    config: GraphConfig,
    checkpointId: string,
    newThreadId: string,
  ): Promise<StateSnapshot> {
    const source = await this.checkpointer.getTuple({ ...config, checkpointId });
    if (source === null) {
      throw new CheckpointError(`Checkpoint not found: ${checkpointId}`, {
        threadId: config.threadId,
        checkpointId,
      });
    }
    const targetConfig: GraphConfig = {
      threadId: newThreadId,
      checkpointNs: config.checkpointNs ?? "",
      ...(config.traceId !== undefined ? { traceId: config.traceId } : {}),
      ...(config.requestId !== undefined ? { requestId: config.requestId } : {}),
    };
    const forked = this.ensureCheckpointId(
      {
        ...source,
        config: targetConfig,
        parentConfig: source.config,
        createdAt: new Date().toISOString(),
        metadata: { ...source.metadata, forkedFrom: checkpointId },
      },
      targetConfig,
    );
    await this.checkpointer.put(targetConfig, forked);
    return forked;
  }

  /**
   * Replay pending writes left by a crash: a write whose timestamp is newer
   * than the latest snapshot was never reflected in a checkpoint, so its node
   * result is applied on top of the restored state. Older writes are dropped
   * (the snapshot already includes them).
   */
  private async consumePendingWrites(
    config: GraphConfig,
    current: StateValues,
  ): Promise<StateValues> {
    const writes = (await this.checkpointer.getWrites?.(config)) ?? [];
    if (writes.length === 0) return current;
    const latest = await this.checkpointer.getTuple(config);
    const latestAt = latest ? Date.parse(latest.createdAt) : 0;
    let next = current;
    for (const [nodeId, payload] of writes) {
      const wrapped =
        typeof payload === "object" && payload !== null && "result" in (payload as Record<string, unknown>);
      const at = wrapped ? Number((payload as { at?: unknown }).at ?? 0) : 0;
      const result = wrapped ? (payload as { result: unknown }).result : payload;
      if (at === 0 || latestAt < at) {
        if (!this.isCommandLike(result)) next = this.applyDelta(next, result as PartialState);
      }
      await this.checkpointer.clearWrites?.(config, nodeId);
    }
    return next;
  }

  private initialState(): StateValues {
    const values: Record<string, unknown> = {};
    for (const channel of this.definition.channels) {
      values[channel.name] = channel.default;
    }
    return values as StateValues;
  }

  private applyDelta(current: StateValues, delta: PartialState): StateValues {
    const next: Record<string, unknown> = { ...current };
    for (const [channelName, update] of Object.entries(delta)) {
      const channel = this.definition.channels.find((c) => c.name === channelName);
      if (channel === undefined) {
        throw new DurableStateError(
          "CHANNEL_NOT_FOUND",
          `Channel "${channelName}" not declared in graph "${this.definition.id}"`,
          {
            context: { channel: channelName, graphId: this.definition.id },
          },
        );
      }
      if (isOverwrite(update)) {
        next[channelName] = (update as { value: unknown }).value;
      } else {
        next[channelName] = channel.reducer(next[channelName], update as any);
      }
    }
    return next as StateValues;
  }

  private isCommandLike(value: unknown): value is Command {
    return (
      typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      ("resume" in value || "update" in value || "goto" in value || "graph" in value)
    );
  }

  private makeSnapshot(
    config: GraphConfig,
    values: StateValues,
    next: string[],
    parentConfig: GraphConfig | null,
    tasks: readonly PendingTask[],
  ): StateSnapshot {
    return {
      values,
      next,
      config: { ...config },
      metadata: {
        source: "loop",
        step: next.length,
        graphId: this.definition.id,
        graphName: this.definition.name,
      },
      createdAt: new Date().toISOString(),
      parentConfig,
      tasks,
    };
  }

  /** Ensure every persisted snapshot carries a stable checkpointId for resume/time-travel. */
  private ensureCheckpointId(
    snapshot: StateSnapshot,
    _config: GraphConfig,
  ): StateSnapshot {
    if (snapshot.config.checkpointId) return snapshot;
    return {
      ...snapshot,
      config: {
        ...snapshot.config,
        checkpointId: `cp_${crypto.randomUUID()}`,
      },
    };
  }
}

