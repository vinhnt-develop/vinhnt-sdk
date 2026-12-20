---
title: "@vinhnt-sdk/schema"
description: "Foundational types, contracts, branded IDs"
lang: "en"
version: "0.26.7"
type: "reference"
category: "API Reference"
sidebarLabel: "schema"
---

## Installation

```bash
npm install @vinhnt-sdk/schema
```

## Exports

### Branded ID Types

```typescript
type RunId = string & { readonly __brand: "RunId" };
type SessionId = string & { readonly __brand: "SessionId" };
type AgentId = string & { readonly __brand: "AgentId" };
type ToolId = string & { readonly __brand: "ToolId" };
```

| Guard | Description |
|-------|-------------|
| `isRunId(value)` | Returns `true` if value is a valid `RunId` |
| `assertRunId(value)` | Throws `VntError` if value is not a valid `RunId` |
| `isSessionId(value)` | Returns `true` if value is a valid `SessionId` |
| `assertSessionId(value)` | Throws `VntError` if value is not a valid `SessionId` |
| `isAgentId(value)` | Returns `true` if value is a valid `AgentId` |
| `assertAgentId(value)` | Throws `VntError` if value is not a valid `AgentId` |
| `isToolId(value)` | Returns `true` if value is a valid `ToolId` |
| `assertToolId(value)` | Throws `VntError` if value is not a valid `ToolId` |
| `assertModelId(value)` | Asserts that a value is a valid `ModelId`, throwing when it is not |

### Error Classes

```typescript
class VntError extends Error {
  code: string;
  cause?: unknown;
}

class ToolNotFoundError extends VntError { code: "TOOL_NOT_FOUND"; }
class ModelNotFoundError extends VntError { code: "MODEL_NOT_FOUND"; }
class ConfigError extends VntError { code: "CONFIG_ERROR"; }
class AuthError extends VntError { code: "AUTH_ERROR"; }
class RateLimitError extends VntError { code: "RATE_LIMIT"; retryAfterMs?: number; }
class TimeoutError extends VntError { code: "TIMEOUT"; }
```

### Model Types

```typescript
type ModelProvider = "openai" | "anthropic" | "google" | "local";

interface ModelCapabilities {
  streaming: boolean;
  toolCalling: boolean;
  imageInput: boolean;
  thinking: boolean;
  structuredOutput: boolean;
}

interface ModelRequest {
  model: string;
  provider: ModelProvider;
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  tools?: ToolSchema[];
  callMetadata?: { attemptId: string; phase: "thinking" | "main" | "repair" | "self-correction" }; // SDK diagnostics only; adapters must not send it upstream
  signal?: AbortSignal;
}

interface ModelResponse {
  id: string;
  content: string;
  toolCalls?: ToolCall[];
  usage: TokenUsage;
  model: string;
  finishReason: "stop" | "tool_calls" | "length" | "error";
  callMetadata?: {
    attemptId: string;
    phase: "thinking" | "main" | "repair" | "self-correction";
    outcome?: "completed" | "failed" | "incomplete";
  };
  metadata?: Record<string, unknown>; // provider diagnostics; omit secrets and prompt bodies
}

interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}
```

### Agent Types

```typescript
interface AgentConfig {
  id: AgentId;
  name: string;
  model: string;
  provider: ModelProvider;
  systemPrompt: string;
  tools: ToolId[];
  maxTurns?: number;
  temperature?: number;
}

interface AgentProfile {
  id: AgentId;
  name: string;
  description: string;
  capabilities: ModelCapabilities;
  createdAt: Date;
}
```

### Session Types

```typescript
interface Session {
  id: SessionId;
  agentId: AgentId;
  messages: Message[];
  createdAt: Date;
  updatedAt: Date;
}

interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCallId?: string;
  name?: string;
}

interface SessionStore {
  get(id: SessionId): Promise<Session | null>;
  save(session: Session): Promise<void>;
  delete(id: SessionId): Promise<void>;
  list(agentId?: AgentId): Promise<Session[]>;
}

interface RunEventStore {
  append(event: RunEvent): Promise<void>;
  list(runId: RunId): Promise<RunEvent[]>;
}
```

### Run Events

```typescript
// Envelope for every persisted run event
interface RunEvent<TData = unknown> {
  readonly id: string;
  readonly runId: RunId;
  readonly sequence: number;
  readonly type: string;
  readonly occurredAt: string;
  readonly traceId: TraceId;
  readonly parentRunId?: RunId;
  readonly data: TData;
  readonly persist?: boolean; // false = live-only (e.g. streaming tokens)
  readonly version?: number;
}

// Typed vocabulary discriminated on `type` — KnownRunEvent (32 members, abbreviated):
type KnownRunEvent =
  | (RunEvent<RunStartedData> & { readonly type: "run.started" })
  | (RunEvent<StepStartedData> & { readonly type: "step.started" })
  | (RunEvent<LlmResponseData> & { readonly type: "llm.response" })
  | (RunEvent<ToolInvokedData> & { readonly type: "tool.invoked" })
  | (RunEvent<ToolCompletedData> & { readonly type: "tool.completed" })
  | (RunEvent<ToolFailedData> & { readonly type: "tool.failed" })
  | (RunEvent<PermissionRequestedData> & { readonly type: "permission.requested" })
  | (RunEvent<RunCompletedData> & { readonly type: "run.completed" })
  | /* …32 members total — see packages/schema/src/contracts/events.ts */;

// Lifecycle events on the AgentRunHandle surface (handle.events() / onEvent())
type AgentEvent = AgentStartedEvent | AgentCompletedEvent | AgentErrorEvent;
```

### Tool Schemas

```typescript
const ToolInputSchema = z.object({
  name: z.string(),
  description: z.string(),
  parameters: z.record(z.unknown()),
});

type ToolSchema = z.infer<typeof ToolInputSchema>;

const ToolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.string(),
});

type ToolCall = z.infer<typeof ToolCallSchema>;
```

### Utilities

```typescript
function wildcardMatch(pattern: string, value: string): boolean;
function ok<T>(value: T): { ok: true; value: T };
function fail<E>(error: E): { ok: false; error: E };
```

## Usage Examples

```typescript
import {
  RunId, isRunId, assertRunId,
  VntError, ToolNotFoundError,
  ok, fail, wildcardMatch,
} from "@vinhnt-sdk/schema";

// Branded ID creation
const runId = "run_abc123" as RunId;
assertRunId(runId); // passes

// Error handling with ok/fail
function divide(a: number, b: number) {
  if (b === 0) return fail(new VntError("Division by zero"));
  return ok(a / b);
}

const result = divide(10, 2);
if (result.ok) {
  console.log(result.value); // 5
}
```

## Error Handling

All custom errors extend `VntError`. Catch them with:

```typescript
try {
  assertRunId("invalid");
} catch (e) {
  if (e instanceof VntError) {
    console.error(e.code, e.message);
  }
}
```

## Dependencies

- `zod` — schema validation and type inference

## Model-call attempt events

`llm.request` and `llm.response` describe one normalized model-call attempt. New fields are optional so events persisted by earlier SDK releases remain valid. A missing `phase` is interpreted as the main generation call.

```typescript
type LlmCallPhase = "thinking" | "main" | "repair" | "self-correction";

interface LlmRequestData {
  step: number;
  attemptId?: string;
  phase?: LlmCallPhase;
  model: string;
  provider?: string;
  params?: { maxTokens?: number; maxCompletionTokens?: number; thinkingBudget?: number; /* other generation settings */ };
  tokenBudget?: {
    requestedMaxTokens?: number;
    effectiveMaxTokens?: number;
    contextLimit?: number;
    estimatedInputTokens?: number;
    clampMargin?: number;
  };
  messages?: LlmSnapshotMessage[];
  tools?: LlmSnapshotToolDef[];
}

interface LlmResponseData {
  attemptId?: string;
  phase?: LlmCallPhase;
  outcome?: "completed" | "failed" | "incomplete";
  error?: string; // safe error name/code, not a raw provider body
  finishReason?: string;
  metadata?: Record<string, unknown>; // provider diagnostics; omit secrets and prompt bodies
}
```

`thinking.completed` correlates to its request through `attemptId`. Its `source` distinguishes the SDK-created thinking prepass from provider-emitted reasoning. The prepass content is not a record of all hidden reasoning generated inside a provider.
