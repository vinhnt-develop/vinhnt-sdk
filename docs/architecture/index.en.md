---
title: Architecture
description: Current vinhnt-sdk architecture and its boundary with the reference application
lang: en
type: concept
category: Architecture
sidebarPosition: 1
---

# Architecture

`vinhnt-sdk` is a TypeScript agent runtime library. It supplies capabilities and contracts; the consuming application decides how to host the agent, persist state, expose APIs, and build a UI. [vinhnt-agent](https://github.com/vinhnt-develop/vinhnt-agent) and [vinhnt-webui](https://github.com/vinhnt-develop/vinhnt-webui) are the reference product demonstrating this boundary.

## Capability layers

```mermaid
flowchart LR
  APP["Host application\nAPI · auth · persistence · policy"] --> CORE["@vinhnt-sdk/core\nAgentKernel · run lifecycle"]
  CORE --> EXEC["step-executor\nModel/tool dispatch · guards"]
  EXEC --> CONTRACTS["schema · llm · tools\ncontracts and tool definitions"]
  EXEC --> PERM["permission · guardrails · sandbox"]
  CORE --> SESSION["session · event"]
  CORE --> OBS["trace"]
  CORE --> EXT["MCP · plugin · knowledge\nworkflow · durable-state · LSP"]
  APP --> UI["Client / UI"]
```

This is a conceptual capability and integration view, not an exact package dependency graph. See the [dependency graph](/docs/architecture/dependency-graph) for package-level relationships.

## SDK responsibilities

- **Kernel and execution:** `core` coordinates runs; `step-executor` handles the loop, model calls, tool dispatch, permission checks, and run events.
- **Contracts and integrations:** `schema`, `llm`, `tools`, and provider packages define types/schemas and seams through which the host supplies models and tools.
- **Controls:** `permission`, `guard`, `guardrails`, and `sandbox` provide configurable primitives. The application still chooses the policy and backend.
- **State and observability:** `session`, `event`, and `trace` provide interfaces, events, and tracing; the application chooses storage and exporters.
- **Extensions:** `mcp`, `plugin`, `knowledge`, `workflow`, `tools-browser`, `lsp`, and `durable-state` add optional capabilities. Some packages are beta or deprecated; check each package README before adopting it.

## Host application responsibilities

The SDK does not create a runnable product by itself. The host application composes the packages it needs, provides credentials/model/storage, supplies auth and tenant context, implements API and persistence adapters, presents relevant events to users, and configures permission and sandbox behavior.

In the reference product, `vinhnt-agent` provides the NestJS runtime, persistence, and APIs; `vinhnt-webui` consumes HTTP/WebSocket streams and presents trajectory and HITL flows. See the [reference product guide](/docs/examples/reference-product).

## Design rules

1. Inject models, storage, and policy through interfaces/configuration; do not bind the app to one provider or persistence system.
2. Keep model wire schemas separate from runtime metadata and tool provenance.
3. Use typed events/schemas so applications can persist, transport, and render lifecycle changes.
4. Treat sandbox as a backend that must be selected and configured; an abstraction alone does not prove isolation.
5. Treat `durable-state` as a standalone beta package, separate from the existing session runtime. A durable checkpointer supplied by the app or an adapter is required to survive restarts.

## Related documentation

- [Package layers](/docs/architecture/package-layers)
- [Dependency graph](/docs/architecture/dependency-graph)
- [Design patterns](/docs/architecture/design-patterns)
- [Reference product: Agent + Web UI](/docs/examples/reference-product)
