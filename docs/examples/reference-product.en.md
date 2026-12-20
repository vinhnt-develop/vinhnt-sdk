---
title: "Reference Product: Agent + Web UI"
description: "How vinhnt-agent and vinhnt-webui integrate vinhnt-sdk into an agent product"
lang: "en"
type: "example"
category: "Examples"
sidebarPosition: 7
---

# Reference Product: Agent + Web UI

`vinhnt-agent` and `vinhnt-webui` are separate applications that demonstrate how to use `@vinhnt-sdk/*` as the foundation for an agent product. They are not part of the SDK monorepo and are not required dependencies for SDK consumers.

## Architecture boundary

```mermaid
flowchart LR
    SDK["vinhnt-sdk\nKernel · tools · permissions · sessions · events"]
    AGENT["vinhnt-agent\nNestJS host · persistence · HTTP / WebSocket"]
    UI["vinhnt-webui\nChat · trajectory · artifacts · HITL UX"]
    MODEL["LLM providers / MCP servers"]
    MODEL --> AGENT
    SDK --> AGENT
    AGENT --> UI
```

| Layer | Repository | Responsibility |
|---|---|---|
| Library | [`vinhnt-sdk`](https://github.com/vinhnt-develop/vinhnt-sdk) | Reusable contracts and capabilities: `AgentKernel`, model/tool interfaces, tool execution, permissions, run events, guardrails, tracing, MCP, and workflow primitives. |
| Product runtime | [`vinhnt-agent`](https://github.com/vinhnt-develop/vinhnt-agent) | Composes the SDK into a NestJS service; provides settings, provider/tool wiring, SQLite persistence, HTTP/WebSocket APIs, workspace behavior, and runtime integration. |
| Product client | [`vinhnt-webui`](https://github.com/vinhnt-develop/vinhnt-webui) | Consumes APIs/event streams to build chat, workspace/session UI, trajectory, artifacts, and approval/user-input surfaces. |

## Example capability flow across layers

| Capability | SDK provides | Agent application owns | Web UI demonstrates |
|---|---|---|---|
| Agent runs and tool execution | `core`, `step-executor`, `tools`, model contracts | Kernel composition, tool registration, runtime context, HTTP/WS run handling | Chat streaming, tool/result rows, and trajectory |
| Permissions and HITL | Permission rules, approval contracts, blocked-on-user/run events | Persisting pending requests, approval/reply/resume APIs, restoring runtime state | Permission/question/elicitation/plan surfaces and waiting state |
| Sessions and history | Session interfaces and event/schema contracts | SQLite repositories, run/session lifecycle, APIs to read and resume sessions | Workspace/session selection, history, and pipeline markers |
| MCP and settings | MCP client/config contracts and tool governance primitives | Persisting server config, connecting/disconnecting, registering MCP tools with the kernel | MCP configuration form and connection/governance state |
| Guardrails and observability | Guard/guardrails, trace spans, GenAI attributes, OTLP exporter | Selecting policy/runtime settings, connecting traces/events to persistence and ops APIs | User-appropriate status and trajectory views |

Adapters, API routes, database schemas, and UI details belong to the applications. Another consumer can replace NestJS, SQLite, Socket.IO, or the Web UI while continuing to use the relevant SDK contracts and capabilities.

## Source code entry points

- Agent kernel wiring and run lifecycle: [`agent.service.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/modules/agent/services/agent.service.ts)
- Provider adapter factory: [`provider-factory.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/infrastructure/model/provider-factory.ts)
- Persisted pending HITL requests: [`hitl-request.repository.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/modules/agent/repositories/hitl-request.repository.ts)
- WebSocket stream/session-event consumer: [`use-agent-stream.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/session/hooks/use-agent-stream.ts)
- Pipeline history/trajectory consumer: [`use-pipeline-history.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/session/hooks/use-pipeline-history.ts)
- Settings schema generated from the agent: [`agent-settings.schema.generated.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/settings/schemas/agent-settings.schema.generated.ts)

## Status and how to use this guide

This guide reflects the workspace structure reviewed on **November 27, 2026**. These repositories are a **reference product under active development**, not an independent benchmark proving every SDK package is production-ready. Workspace status documents have their own dates; for test results or release status, check each repository's current status and published package versions instead of inferring them from this example.

To use the SDK independently, start with the [Quick Start](/docs/getting-started/quickstart). For a service integration example, see [Full Stack](/docs/examples/full-stack) and the source of the reference repositories above.
