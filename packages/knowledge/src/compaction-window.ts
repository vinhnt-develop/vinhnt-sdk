import type { ChatMessage } from "@vinhnt-sdk/schema";

export interface CompactionWindowOptions {
  /** Always keep this many messages at the start (default 0). */
  readonly headCount?: number;
  /** Always keep this many messages at the end. */
  readonly tailCount: number;
  /** Pin every system message, wherever it is (default true). */
  readonly pinSystem?: boolean;
  /**
   * Pin the first user message (the original task statement) wherever it is
   * (default true). This replaces the arbitrary "keep N first messages".
   */
  readonly keepFirstUser?: boolean;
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
  const headEnd = Math.min(Math.max(options.headCount ?? 0, 0), messages.length);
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
  // Index in the ORIGINAL list: the first user message is usually already in
  // the head, and must not cause a second, unrelated message to be pinned.
  const firstUserIndex = messages.findIndex((message) => message.role === "user");
  const isPinned = (message: ChatMessage, index: number): boolean => {
    const globalIndex = headEnd + index;
    if (pinSystem && message.role === "system") return true;
    if (options.keepFirstUser !== false && globalIndex === firstUserIndex) return true;
    return false;
  };
  const pinned = middleAll.filter((message, index) => isPinned(message, index));
  const middle = middleAll.filter((message, index) => !isPinned(message, index));

  return { head, middle, tail, pinned };
}
