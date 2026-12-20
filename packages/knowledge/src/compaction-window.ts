import type { ChatMessage } from "@vinhnt-sdk/schema";

export interface CompactionWindowOptions {
  /** Always keep this many messages at the start. */
  readonly headCount: number;
  /** Always keep this many messages at the end. */
  readonly tailCount: number;
  /** Pin every system message, wherever it is (default true). */
  readonly pinSystem?: boolean;
}

export interface CompactionWindow {
  readonly head: readonly ChatMessage[];
  readonly middle: readonly ChatMessage[];
  readonly tail: readonly ChatMessage[];
  /** System messages found inside the middle, kept verbatim in order. */
  readonly pinned: readonly ChatMessage[];
}

/**
 * Choose which messages a compactor keeps verbatim.
 *
 * Learned from other agent runtimes instead of a fixed "keep 3 at the head":
 * - the system prompt is pinned by ROLE, not by position;
 * - the tail never starts inside a tool result: it is extended backwards to
 *   include the assistant message that issued the tool call, so a summary can
 *   never orphan a tool result (providers reject that).
 */
export function selectCompactionWindow(
  messages: readonly ChatMessage[],
  options: CompactionWindowOptions,
): CompactionWindow {
  const headEnd = Math.min(Math.max(options.headCount, 0), messages.length);
  let tailStart = Math.max(headEnd, messages.length - Math.max(options.tailCount, 0));

  // Pair-safe tail: never split assistant(toolCalls) from its tool results.
  while (tailStart > headEnd && messages[tailStart]?.role === "tool") {
    const toolCallId = messages[tailStart]!.toolCallId;
    let j = tailStart - 1;
    while (j >= headEnd) {
      const candidate = messages[j]!;
      if (
        candidate.role === "assistant" &&
        candidate.toolCalls?.some((call) => call.id === toolCallId)
      ) {
        break;
      }
      j--;
    }
    if (j < headEnd) break;
    tailStart = j;
  }

  const head = messages.slice(0, headEnd);
  const tail = messages.slice(tailStart);
  const middleAll = messages.slice(headEnd, tailStart);

  const pinSystem = options.pinSystem !== false;
  const pinned = pinSystem
    ? middleAll.filter((message) => message.role === "system")
    : [];
  const middle = pinSystem
    ? middleAll.filter((message) => message.role !== "system")
    : middleAll;

  return { head, middle, tail, pinned };
}
