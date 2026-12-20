import type {
  ChatMessage,
  CompressionSummary,
  ConversationCompactor,
  ModelProvider,
} from "@vinhnt-sdk/schema";
import { ContextCompressor } from "./compressor.js";
import { LlmCompactor, type LlmCompactorOptions } from "./llm-compactor.js";

/** Tuning for {@link TwoStageCompactor}. */
export interface TwoStageCompactorOptions extends Partial<LlmCompactorOptions> {
  /** Tool-output chars kept by the cheap pruning stage (default 500). */
  readonly maxToolOutputLength?: number;
  /** Rule-based fallback used when the summarizer fails (default: ContextCompressor). */
  readonly fallback?: ConversationCompactor;
  /** Summarizer deadline in ms (default 60_000). */
  readonly timeoutMs?: number;
}

/**
 * Production-oriented compactor: cheap deterministic pruning first, then a
 * semantic LLM summary of the middle.
 *
 * 1. **Micro-compaction** — truncate verbose tool output outside the protected
 *    head/tail (no model call, cannot fail).
 * 2. **Macro-compaction** — the LLM summarizes the remaining middle with a
 *    deadline; on error/timeout it falls back to the rule-based digest so a
 *    provider hiccup never leaves the run uncompacted.
 */
export class TwoStageCompactor implements ConversationCompactor {
  private readonly pruner: ContextCompressor;
  private readonly summarizer: LlmCompactor;
  private readonly fallback: ConversationCompactor;
  private readonly timeoutMs: number;

  constructor(model: ModelProvider, options: TwoStageCompactorOptions = {}) {
    const { fallback, timeoutMs, maxToolOutputLength, ...llmOptions } = options;
    this.pruner = new ContextCompressor({
      maxToolOutputLength: maxToolOutputLength ?? 500,
    });
    this.summarizer = new LlmCompactor(model, llmOptions);
    this.fallback = fallback ?? new ContextCompressor();
    this.timeoutMs = timeoutMs ?? 60_000;
  }

  async compact(
    messages: readonly ChatMessage[],
    signal?: AbortSignal,
  ): Promise<{ messages: readonly ChatMessage[]; summary: CompressionSummary }> {
    const pruned = this.pruner.pruneToolOutputs(messages);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      return await this.summarizer.compact(pruned, controller.signal);
    } catch {
      // Never fail the run because the summarizer is unavailable.
      return this.fallback.compact(pruned, signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
