---
title: "@vinhnt-sdk/provider-openai-compatible"
description: "OpenAI-compatible provider and generic preset factory"
version: "0.29.1"
lang: "en"
type: "reference"
category: "API Reference"
sidebarLabel: "provider-openai-compatible"
---

# @vinhnt-sdk/provider-openai-compatible

A model provider for any API compatible with the OpenAI chat completions format. Provider-specific presets belong in the consuming application.

## Imports

```ts
import {
  OpenAICompatibleProvider,
  createProviderFromPreset,
  buildRequest,
  fromOpenAIStreamChunk,
  createSSEStream,
} from "@vinhnt-sdk/provider-openai-compatible";
```

---

## OpenAICompatibleProvider

Model provider that implements the vinhnt-sdk LLM provider interface for OpenAI-compatible APIs.

### Constructor

```ts
new OpenAICompatibleProvider(config: OpenAICompatibleProviderOptions)
```

### Configuration

```ts
const provider = new OpenAICompatibleProvider({
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: process.env.DEEPSEEK_API_KEY,
  defaultModel: "deepseek-chat",
  headers: { "X-Custom": "value" },
});
```

### Methods

#### `chat(request)`

Send a chat completion request.

```ts
const response = await provider.chat({
  messages: [{ role: "user", content: "Hello" }],
  temperature: 0.7,
  maxTokens: 1024,
});
```

#### `chatStream(request)`

Send a streaming chat completion request.

```ts
const stream = await provider.chatStream({
  messages: [{ role: "user", content: "Write a story" }],
});

for await (const chunk of stream) {
  process.stdout.write(chunk.content);
}
```

---

## Generic Provider Presets

`createProviderFromPreset(preset, options?)` creates an OpenAI-compatible provider from application-supplied settings. Provider-specific endpoints, model names, capabilities, and credentials stay in the host application.

```ts
import { createProviderFromPreset } from "@vinhnt-sdk/provider-openai-compatible";

const provider = createProviderFromPreset({
  name: process.env.MODEL_PROVIDER!,
  baseUrl: process.env.MODEL_BASE_URL!,
  defaultModel: process.env.MODEL_NAME!,
  contextLimit: Number(process.env.MODEL_CONTEXT_LIMIT ?? 32000),
  capabilities: { streaming: true, toolCalling: true },
}, { apiKey: process.env.MODEL_API_KEY });
```

---

## buildRequest

Build an OpenAI-compatible request body from options.

```ts
const body = buildRequest({
  model: "gpt-4",
  messages: [{ role: "user", content: "Hello" }],
  temperature: 0.7,
  maxTokens: 1024,
  tools: [...],
  stream: true,
});
```

### Parameters

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `model` | `string` | — | Model identifier |
| `messages` | `Message[]` | — | Conversation messages |
| `temperature` | `number` | `0.7` | Sampling temperature |
| `maxTokens` | `number` | `4096` | Maximum tokens to generate |
| `tools` | `Tool[]` | `[]` | Available tools for function calling |
| `stream` | `boolean` | `false` | Enable streaming |

---

## fromOpenAIStreamChunk

Convert raw OpenAI stream chunks into typed stream events.

```ts
const rawChunk = { choices: [{ delta: { content: "Hello" } }] };
const events = fromOpenAIStreamChunk(rawChunk);
// [{ type: "text", content: "Hello" }]
```

### Return Value

| Chunk Field | Event Type | Description |
|------------|------------|-------------|
| `delta.content` | `text` | Text content chunk |
| `delta.reasoning_content` | `thinking` | DeepSeek reasoner chain-of-thought |
| `delta.tool_calls` | `tool_call` | Tool call chunk (`id`, `name`, `args`; deltas use `__delta`) |
| `finish_reason` | `finish` | Stream finished |
| `logprobs` | `logprobs` | Token logprobs |
| `usage` | `usage` | Token usage (final chunk) |

---

## createSSEStream

Server-Sent Events parser for handling streaming HTTP responses. An async generator of parsed `OpenAIStreamChunk`s.

```ts
for await (const chunk of createSSEStream(response.body)) {
  console.log(chunk.choices[0]?.delta?.content);
}
```

### Signature

```ts
createSSEStream(body, signal?, state?): AsyncIterable<OpenAIStreamChunk>
```

- `body` — Response body (bytes/async iterable).
- `signal` — Optional `AbortSignal` to stop parsing.
- `state` — Optional parse state; lets the consumer distinguish a clean `[DONE]` completion from a truncated stream.

---

## Types

### OpenAICompatibleProviderOptions

```ts
interface OpenAICompatibleProviderOptions {
  baseUrl: string;
  apiKey?: string;
  defaultModel: string;
  providerName?: string;
  headers?: Record<string, string>;
  contextLimit?: number;
  pricing?: ModelPricing;
  capabilities?: Partial<ModelCapabilities>;
  retry?: RetryOptions;
  timeoutMs?: number;
  includeUsage?: boolean;
  onWireRequest?: (
    url: string,
    body: OpenAICompatibleRequestBody,
    callMetadata?: ModelCallMetadata,
  ) => void | Promise<void>;
  onWireResponse?: (
    url: string,
    status: number,
    body: unknown,
    callMetadata?: ModelCallMetadata,
  ) => void | Promise<void>;
}
```

`onWireRequest` runs immediately before each HTTP attempt and receives the final OpenAI-compatible JSON body after request shaping. `onWireResponse` receives each retryable error response and the final response; for streaming calls its body contains the raw SSE text and content type. Both hooks may be asynchronous. The provider waits for each hook to finish, ignores hook failures, and never passes authentication headers or credentials to either hook.

### OpenAICompatibleRequestBody

```ts
interface OpenAICompatibleRequestBody {
  model: string;
  messages: Array<{
    role: "system" | "user" | "assistant" | "tool";
    content: string | null;
    tool_call_id?: string;
    tool_calls?: ToolCall[];
  }>;
  temperature?: number;
  max_tokens?: number;
  tools?: ToolDefinition[];
  stream?: boolean;
}
```

### Stream Events

Returned by `fromOpenAIStreamChunk`:

```ts
type StreamChunkEvent =
  | { type: "text"; content: string }
  | { type: "thinking"; content: string }
  | { type: "tool_call"; id?: string; name?: string; args?: Record<string, unknown> }
  | { type: "finish"; reason: string }
  | { type: "logprobs"; logprobs: unknown }
  | { type: "usage"; inputTokens: number; outputTokens: number; reasoningTokens?: number };
```

---

## Dependencies

| Package | Purpose |
|---------|---------|
| `@vinhnt-sdk/schema` | Type definitions |
| `@vinhnt-sdk/config` | Configuration interfaces |
| `@vinhnt-sdk/llm` | Provider interface contract |

---

## Example: Full Provider Setup

```ts
import { OpenAICompatibleProvider } from "@vinhnt-sdk/provider-openai-compatible";

const provider = new OpenAICompatibleProvider({
  baseUrl: process.env.MODEL_BASE_URL!,
  apiKey: process.env.MODEL_API_KEY,
  defaultModel: process.env.MODEL_NAME!,
  contextLimit: Number(process.env.MODEL_CONTEXT_LIMIT ?? 32000),
});

const response = await provider.chat({
  messages: [
    { role: "system", content: "You are a helpful assistant." },
    { role: "user", content: "Explain quantum computing briefly." },
  ],
  temperature: 0.5,
  maxTokens: 512,
});

console.log(response.choices[0].message.content);
```
