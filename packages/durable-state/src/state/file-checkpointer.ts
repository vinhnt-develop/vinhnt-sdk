import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { GraphConfig } from "./checkpoint.js";
import { BaseCheckpointer, type CheckpointThreadRecord } from "./base-checkpointer.js";
import { CheckpointError } from "../errors.js";

/**
 * JSON-file checkpointer for local/desktop deployments.
 *
 * One file per thread+namespace; every operation is read-modify-write with an
 * atomic temp+rename, so a crash never leaves a half-written checkpoint.
 * Concurrency model: one writer process per directory (a desktop agent);
 * a multi-writer deployment should implement {@link BaseCheckpointer} on its
 * database instead (and run the conformance suite from `testing`).
 *
 * This is the reference implementation of {@link BaseCheckpointer}: an app
 * adapter only needs `readThread` / `writeThread` / `listThreads`.
 */
export class FileCheckpointer extends BaseCheckpointer {
  constructor(private readonly directory: string) {
    super();
  }

  private fileFor(config: GraphConfig): string {
    const safe = `${config.threadId}__${config.checkpointNs ?? "root"}`.replace(
      /[^a-zA-Z0-9._-]/g,
      "_",
    );
    return join(this.directory, `${safe}.json`);
  }

  protected async readThread(config: GraphConfig): Promise<CheckpointThreadRecord> {
    const file = this.fileFor(config);
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as Partial<CheckpointThreadRecord>;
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

  protected async writeThread(
    config: GraphConfig,
    record: CheckpointThreadRecord,
  ): Promise<void> {
    const file = this.fileFor(config);
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, JSON.stringify(record), "utf8");
    await rename(tmp, file);
  }

  protected override async listThreads(
    threadId: string,
  ): Promise<readonly CheckpointThreadRecord[]> {
    let files: string[];
    try {
      files = await readdir(this.directory);
    } catch {
      return [];
    }
    const records: CheckpointThreadRecord[] = [];
    for (const file of files) {
      if (!file.startsWith(`${threadId}__`) || !file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(
          await readFile(join(this.directory, file), "utf8"),
        ) as Partial<CheckpointThreadRecord>;
        records.push({
          snapshots: parsed.snapshots ?? [],
          writes: parsed.writes ?? [],
        });
      } catch {
        // A corrupt file must not hide the rest of the history.
      }
    }
    return records;
  }

  override async delete(config: GraphConfig): Promise<void> {
    await rm(this.fileFor(config), { force: true });
  }
}

/** Create a file-backed checkpointer rooted at `directory`. */
export function createFileCheckpointer(directory: string): FileCheckpointer {
  return new FileCheckpointer(directory);
}
