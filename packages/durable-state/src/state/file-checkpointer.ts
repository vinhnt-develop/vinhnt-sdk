import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Checkpointer, GraphConfig, StateSnapshot } from "./checkpoint.js";
import { CheckpointError } from "../errors.js";

interface ThreadFile {
  snapshots: StateSnapshot[];
  writes: Array<[string, unknown]>;
}

/**
 * JSON-file checkpointer for local/desktop deployments.
 *
 * One file per thread+namespace; every operation is read-modify-write with an
 * atomic temp+rename, so a crash never leaves a half-written checkpoint.
 * Concurrency model: one writer process per directory (a desktop agent);
 * a multi-writer deployment should use a database-backed checkpointer.
 */
export class FileCheckpointer implements Checkpointer {
  constructor(private readonly directory: string) {}

  private fileFor(config: GraphConfig): string {
    const safe = `${config.threadId}__${config.checkpointNs ?? "root"}`.replace(
      /[^a-zA-Z0-9._-]/g,
      "_",
    );
    return join(this.directory, `${safe}.json`);
  }

  private async read(config: GraphConfig): Promise<ThreadFile> {
    const file = this.fileFor(config);
    try {
      const raw = await readFile(file, "utf8");
      const parsed = JSON.parse(raw) as Partial<ThreadFile>;
      return {
        snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
        writes: Array.isArray(parsed.writes) ? parsed.writes : [],
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return { snapshots: [], writes: [] };
      }
      throw new CheckpointError(`Cannot read checkpoint file ${file}`, {
        threadId: config.threadId,
        cause: err,
      });
    }
  }

  private async write(config: GraphConfig, data: ThreadFile): Promise<void> {
    const file = this.fileFor(config);
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, JSON.stringify(data), "utf8");
    await rename(tmp, file);
  }

  async put(config: GraphConfig, snapshot: StateSnapshot): Promise<void> {
    const data = await this.read(config);
    data.snapshots.push(snapshot);
    await this.write(config, data);
  }

  async putWrites(
    config: GraphConfig,
    writes: readonly [string, unknown][],
  ): Promise<void> {
    const data = await this.read(config);
    data.writes.push(...writes);
    await this.write(config, data);
  }

  async getWrites(config: GraphConfig): Promise<readonly [string, unknown][]> {
    return (await this.read(config)).writes;
  }

  async clearWrites(config: GraphConfig, nodeId?: string): Promise<void> {
    const data = await this.read(config);
    data.writes =
      nodeId === undefined
        ? []
        : data.writes.filter(([id]) => id !== nodeId);
    await this.write(config, data);
  }

  async getTuple(config: GraphConfig): Promise<StateSnapshot | null> {
    const { snapshots } = await this.read(config);
    if (snapshots.length === 0) return null;
    if (config.checkpointId) {
      for (let i = snapshots.length - 1; i >= 0; i--) {
        const snapshot = snapshots[i]!;
        if (snapshot.config.checkpointId === config.checkpointId) return snapshot;
      }
      return null;
    }
    return snapshots[snapshots.length - 1] ?? null;
  }

  async list(threadId: string): Promise<readonly StateSnapshot[]> {
    const { readdir } = await import("node:fs/promises");
    let files: string[];
    try {
      files = await readdir(this.directory);
    } catch {
      return [];
    }
    const results: StateSnapshot[] = [];
    for (const file of files) {
      if (!file.startsWith(`${threadId}__`) || !file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(
          await readFile(join(this.directory, file), "utf8"),
        ) as Partial<ThreadFile>;
        results.push(...(parsed.snapshots ?? []));
      } catch {
        // A corrupt file must not hide the rest of the history.
      }
    }
    return results
      .map((snapshot, index) => ({ snapshot, index }))
      .sort(
        (a, b) =>
          b.snapshot.createdAt.localeCompare(a.snapshot.createdAt) ||
          b.index - a.index,
      )
      .map(({ snapshot }) => snapshot);
  }

  async delete(config: GraphConfig): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(this.fileFor(config), { force: true });
  }
}

/** Create a file-backed checkpointer rooted at `directory`. */
export function createFileCheckpointer(directory: string): FileCheckpointer {
  return new FileCheckpointer(directory);
}
