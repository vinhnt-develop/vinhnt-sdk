/**
 * @module @vinhnt-sdk/tool-saga
 * Saga tracking for tool execution: record tool calls per step, register
 * compensating actions, and roll back steps (or the whole run) in reverse.
 */

import { getLogger } from "@vinhnt-sdk/schema";

/** A recorded tool invocation within a saga step. */
export interface SagaEntry {
  toolId: string;
  toolName: string;
  input: unknown;
  output: unknown;
  timestamp: number;
  step: number;
}

/** A compensating action registered for a tool to undo its effect on rollback. */
export interface CompensationAction {
  entry: SagaEntry;
  compensate(): Promise<void>;
}

const COMPENSATION_TIMEOUT = 5_000;
const COMPENSATION_ATTEMPTS = 2;
const COMPENSATION_BACKOFF_MS = 250;

/** One compensation that could not be completed. */
export interface RollbackFailure {
  toolId: string;
  toolName: string;
  error: Error;
}

/** Result of a rollback: what succeeded and what still needs manual repair. */
export interface RollbackReport {
  rolledBack: number;
  failures: RollbackFailure[];
}

/** Tracks tool calls per step and rolls back compensating actions in reverse order. */
export class ToolSaga {
  private readonly steps = new Map<number, SagaEntry[]>();
  private readonly compensations = new Map<string, CompensationAction>();
  private readonly rolledBack = new Set<string>();

  record(entry: SagaEntry): void {
    const entries = this.steps.get(entry.step) ?? [];
    entries.push(entry);
    this.steps.set(entry.step, entries);
  }

  registerCompensation(toolId: string, action: CompensationAction): void {
    this.compensations.set(toolId, action);
  }

  /** Patch a recorded entry (e.g. attach the output once the tool resolved). */
  updateEntry(toolId: string, patch: Partial<Omit<SagaEntry, "toolId">>): void {
    for (const entries of this.steps.values()) {
      const entry = entries.find((e) => e.toolId === toolId);
      if (entry) {
        Object.assign(entry, patch);
        return;
      }
    }
  }

  getEntries(step?: number): SagaEntry[] {
    if (step !== undefined) return this.steps.get(step) ?? [];
    const all: SagaEntry[] = [];
    const sorted = [...this.steps.keys()].sort((a, b) => b - a);
    for (const s of sorted) all.push(...(this.steps.get(s) ?? []));
    return all;
  }

  async rollbackStep(step: number): Promise<RollbackReport> {
    const report: RollbackReport = { rolledBack: 0, failures: [] };
    const entries = this.steps.get(step);
    if (!entries) return report;

    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (this.rolledBack.has(entry.toolId)) continue;
      const action = this.compensations.get(entry.toolId);
      if (action) {
        let lastError: Error | undefined;
        for (let attempt = 1; attempt <= COMPENSATION_ATTEMPTS; attempt++) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              action.compensate(),
              new Promise<void>((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error("Compensation timed out")),
                  COMPENSATION_TIMEOUT,
                );
              }),
            ]);
            lastError = undefined;
            break;
          } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
            if (attempt < COMPENSATION_ATTEMPTS) {
              await new Promise((resolve) => setTimeout(resolve, COMPENSATION_BACKOFF_MS));
            }
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        }
        if (lastError) {
          // Never swallow: the caller gets a report and decides how to repair.
          report.failures.push({ toolId: entry.toolId, toolName: entry.toolName, error: lastError });
          getLogger().warn(`[saga] Compensation failed for ${entry.toolName}(${entry.toolId}):`, lastError);
        } else {
          report.rolledBack++;
        }
      }
      this.rolledBack.add(entry.toolId);
    }
    this.steps.delete(step);
    return report;
  }

  async rollbackAll(): Promise<RollbackReport> {
    const report: RollbackReport = { rolledBack: 0, failures: [] };
    const sorted = [...this.steps.keys()].sort((a, b) => b - a);
    for (const step of sorted) {
      const stepReport = await this.rollbackStep(step);
      report.rolledBack += stepReport.rolledBack;
      report.failures.push(...stepReport.failures);
    }
    return report;
  }

  clear(): void {
    this.steps.clear();
    this.compensations.clear();
    this.rolledBack.clear();
  }
}