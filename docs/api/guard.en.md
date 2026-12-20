---
title: "@vinhnt-sdk/guard"
description: "Circuit breaker, loop detection, tool timeout, monotonic guards, secret redaction"
lang: en
type: "reference"
category: "API Reference"
sidebarLabel: guard
version: "0.26.9"
---

# @vinhnt-sdk/guard

Circuit breaker, loop detection, tool timeout, monotonic guards, and secret redaction for resilient agent execution.

## Exports

### `evaluateGuards(guards, ctx, input)`

Evaluate multiple guards with monotonic semantics — once denied, cannot be reopened.

```ts
import { evaluateGuards } from "@vinhnt-sdk/guard";

const result = await evaluateGuards(
  [
    { name: "safety", check: async () => ({ decision: "allow" }) },
    { name: "rate-limit", check: async () => ({ decision: "deny", reason: "too fast" }) },
  ],
  { toolId: "my-tool" },
  { toolName: "read_file", input: { path: "/etc/passwd" } },
);
// result.decision → "deny" (monotonic: later guards can't override)
```

### `CircuitBreaker`

Track consecutive failures and open the circuit after a threshold. Prevents cascading failures in repeated tool calls.

```ts
import { CircuitBreaker } from "@vinhnt-sdk/guard";

const breaker = new CircuitBreaker({
  failureThreshold: 5,
  recoveryTimeout: 60000,
  halfOpenMaxAttempts: 3,
});

try {
  const result = await breaker.execute(async () => {
    return await riskyOperation();
  });
} catch (error) {
  if (error instanceof CircuitBreakerOpenError) {
    console.log("Circuit is open, retry later");
  }
}
```

**Methods:**

- `execute(fn)` — Execute function through circuit breaker. Throws `CircuitBreakerOpenError` when circuit is open.
- `getState()` — Return current circuit state.
- `reset()` — Manually reset circuit to closed state.
- `getFailureCount()` — Return current consecutive failure count.

### `CircuitBreakerOpenError`

Error thrown when circuit breaker is open. This error is retryable — the caller should back off and retry later.

```ts
import { CircuitBreakerOpenError } from "@vinhnt-sdk/guard";

try {
  await breaker.execute(fn);
} catch (e) {
  if (e instanceof CircuitBreakerOpenError) {
    // Retryable — wait and try again
    console.log(`Circuit opens until ${e.retryAfter}`);
  }
}
```

**Properties:**

- `retryAfter` — Timestamp (ms) when circuit may transition to half-open

### `LoopDetector`

Detect repeated tool calls that may indicate agent loops. Tracks call patterns and flags suspicious repetition.

```ts
import { LoopDetector } from "@vinhnt-sdk/guard";

const detector = new LoopDetector({
  maxRepetitions: 3,
  windowMs: 60000,
  patternSize: 5,
});

detector.recordCall({ tool: "read_file", params: { path: "/foo" } });
detector.recordCall({ tool: "read_file", params: { path: "/foo" } });
detector.recordCall({ tool: "read_file", params: { path: "/foo" } });

if (detector.isLoopDetected()) {
  console.log("Agent loop detected!");
}
```

**Methods:**

- `recordCall(call)` — Record a tool call with metadata
- `isLoopDetected()` — Check if a loop pattern is detected
- `getLoopInfo()` — Return details about detected loop
- `reset()` — Clear all recorded calls

### `withToolTimeout`

Wrap tool execution with a timeout. Automatically aborts if execution exceeds the limit.

```ts
import { withToolTimeout } from "@vinhnt-sdk/guard";

const result = await withToolTimeout("long-running-tool", 10_000, async (signal) => {
  return await longRunningTool(params, { abortSignal: signal });
});
```

**Signature:** `withToolTimeout<T>(toolId: string, timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T>`

Throws `ToolTimeoutError` when the limit is exceeded.

### `ToolTimeoutError`

Error thrown when tool execution exceeds timeout. This error is non-retryable — retrying immediately will likely timeout again.

```ts
import { ToolTimeoutError, withToolTimeout } from "@vinhnt-sdk/guard";

try {
  await withToolTimeout("my-tool", 10_000, fn);
} catch (e) {
  if (e instanceof ToolTimeoutError) {
    // Non-retryable
    console.log(`Timed out after ${e.timeoutMs}ms`);
  }
}
```

**Properties:**

- `timeoutMs` — The timeout that was exceeded

## Types

### `GuardDecision`

```ts
type GuardDecision = "allow" | "deny" | "escalate";
```

### `ToolGuard`

```ts
interface ToolGuard {
  readonly name: string;
  check: (ctx: ToolGuardContext, toolCall: ToolGuardInput) => Promise<ToolGuardDecision>;
}
```

### `CircuitState`

```ts
type CircuitState = "closed" | "open" | "half_open" | (string & {});
```

- `closed` — Normal operation, calls pass through
- `open` — Circuit tripped, calls are rejected
- `half_open` — Recovery test, limited calls allowed

### `CircuitBreakerConfig`

```ts
interface CircuitBreakerConfig {
  failureThreshold: number;
  recoveryTimeout: number;
  halfOpenMaxAttempts?: number;
  onStateChange?: (from: CircuitState, to: CircuitState) => void;
}
```

### `LoopDetectorConfig`

```ts
interface LoopDetectorConfig {
  maxRepetitions: number;
  windowMs: number;
  patternSize?: number;
  onLoopDetected?: (info: LoopInfo) => void;
}
```

## Usage Patterns

### Combining Guards

```ts
import { CircuitBreaker, LoopDetector, withToolTimeout } from "@vinhnt-sdk/guard";

const breaker = new CircuitBreaker({ failureThreshold: 3, recoveryTimeout: 30000 });
const detector = new LoopDetector({ maxRepetitions: 5, windowMs: 60000 });

async function safeToolCall(toolId, toolFn) {
  if (detector.isLoopDetected()) throw new Error("Loop detected");
  return breaker.execute(() => withToolTimeout(toolId, 15_000, () => toolFn()));
}
```

## Security Re-exports

The guard package now includes security utilities (merged from `@vinhnt-sdk/security`):

### `redactSecrets(text)`

Redact secrets from text using default patterns.

### `detectSecrets(text)`

Detect suspected secrets in text.

### `sanitizeForLLM(text, source?)`

Sanitize external text before it enters the LLM context window.

### `detectInjectionPatterns(text)`

Check whether text contains suspected prompt injection patterns.

### `SecretRedactor`

 Injectable redactor with custom patterns.

## Dependencies

- `@vinhnt-sdk/schema`
