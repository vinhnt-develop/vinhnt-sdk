---
title: vinhnt-sdk
description: AI Agent SDK for TypeScript
lang: en
type: concept
category: Getting Started
---

# Build AI agents with TypeScript

vinhnt-sdk is a composable set of TypeScript libraries for building AI agent runtimes. The reference product is [`vinhnt-agent`](https://github.com/vinhnt-develop/vinhnt-agent) together with [`vinhnt-webui`](https://github.com/vinhnt-develop/vinhnt-webui): these projects demonstrate how the SDK can be integrated into an agent with APIs, persistence, and a user experience. They are SDK consumers, not packages inside the SDK.

## What is vinhnt-sdk?

vinhnt-sdk is designed for TypeScript applications that want to own their host, APIs, and persistence. Its packages provide a kernel, tool execution, permissions, sessions, provider seams, MCP, guardrails, tracing, and workflow primitives. The reference agent and Web UI show how these capabilities fit together in a real product.

### Key Features

- **Tool System** - Define and manage tools with type-safe schemas and validation
- **Plugin Architecture** - Extend functionality through a powerful plugin system
- **Event-driven** - React to agent lifecycle events and custom events
- **Security-first** - Built-in permission system with risk-level classifications
- **Observable** - Comprehensive logging, metrics, and tracing capabilities

## Reference Product: Agent + Web UI

`vinhnt-agent` is a NestJS runtime/service that uses `@vinhnt-sdk/*` packages and connects the kernel to tools, settings, persistence, MCP, permissions, run lifecycle, and HTTP/WebSocket APIs. `vinhnt-webui` is a separate client that consumes those APIs and event streams to provide chat, trajectory, artifacts, settings, and human-in-the-loop controls.

This is evidence of an end-to-end integration and an architecture example, not a claim that every demonstrated feature is supplied by the SDK itself. For example, SQLite persistence and the API belong to the agent application; the UI and generated settings schema belong to the application layer. See the [reference product guide](/docs/examples/reference-product) for the capability boundary.

## Quick Install

```bash
pnpm add @vinhnt-sdk/core @vinhnt-sdk/tools @vinhnt-sdk/session @vinhnt-sdk/provider-openai-compatible zod
```

## 5-Minute Example

```typescript
import { AgentKernel, defineTool } from '@vinhnt-sdk/core'
import { NullRunEventStore } from '@vinhnt-sdk/session'
import { OpenAICompatibleProvider } from '@vinhnt-sdk/provider-openai-compatible'
import { z } from 'zod'

const calculator = defineTool({
  name: 'calculator',
  description: 'Perform basic calculations',
  risk: 'read',
  input: z.object({ expression: z.string().describe('Math expression') }),
  async execute({ expression }) {
    return eval(expression)
  },
})

const kernel = new AgentKernel({
  model: new OpenAICompatibleProvider({
    baseUrl: 'https://api.openai.com/v1',
    apiKey: process.env.OPENAI_API_KEY!,
    defaultModel: 'gpt-4o-mini',
  }),
  store: new NullRunEventStore(),
  tools: [calculator.toDefinition()],
})

const handle = kernel.run('Calculate 15 * 23', {
  requestId: 'req-1',
  traceId: 'trace-1',
  actorId: 'user-1',
  tenantId: 'default',
})
await handle.completed
```

## Next Steps

- [Getting Started](/docs/getting-started) - Set up your development environment
- [Architecture](/docs/architecture) - Understand the SDK's design
- [API Reference](/docs/api) - Explore the complete API
- [Examples](/docs/examples) - See real-world usage patterns
- [Reference Product](/docs/examples/reference-product) - See how `vinhnt-agent` and `vinhnt-webui` integrate the SDK

## Community

Join our growing community of developers building the next generation of AI agents. Report issues, request features, and share your projects on GitHub.
