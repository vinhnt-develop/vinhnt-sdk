---
title: "Packages"
description: "Foundational and optional package groups in vinhnt-sdk"
lang: "en"
type: "concept"
category: "Architecture"
sidebarPosition: 4
---

# Packages

The monorepo currently has **18 packages**. This grouping helps consumers choose packages by role; it does not mean every consumer must directly install every foundational package. Install the entry points you use and let the package manager resolve transitive dependencies.

## Foundational runtime

| Package | Role |
|---|---|
| `schema` | Shared contracts, schemas, events, and IDs |
| `config` | Configuration, settings, and credential resolution |
| `llm` | Model interfaces and provider registry |
| `tools` | Tool definitions, registry, and built-in tools |
| `sandbox` | Interfaces plus host/process/container backends; the app selects a scope |
| `guard` | Timeout, loop/circuit guards, and redaction |
| `session` | Session state/store interfaces and run events |
| `permission` | Permission rules and approval contracts/store |
| `step-executor` | Model/tool execution and run loop |
| `core` | `AgentKernel`, orchestration, lifecycle, and multi-agent helpers |
| `provider-openai-compatible` | Provider for OpenAI Chat Completions-compatible endpoints |

For a minimal example, install `@vinhnt-sdk/core`, `@vinhnt-sdk/tools`, `@vinhnt-sdk/session`, the provider you need, and `zod`; `core` declares its required runtime packages as dependencies.

## Optional and supporting packages

| Package | Role / note |
|---|---|
| `plugin` | Plugin registry, manifests, and hooks |
| `knowledge` | Memory, context, and skill primitives |
| `event` | Typed event bus and decoupled communication |
| `mcp` | MCP client and server-provided tools |
| `trace` | Tracing, GenAI attributes, OTLP, and cost tracking |
| `security` | Compatibility/deprecated utilities; prefer `guard` |
| `lsp` | Language Server Protocol integration |
| `guardrails` | Input/output guardrail primitives; check package status |
| `workflow` | Sequential/parallel/conditional workflow primitives |
| `test-utils` | Test helpers; not a product runtime package |
| `tools-browser` | Browser/computer-use and image-generation tools with host-injected drivers |
| `durable-state` | Graph state/checkpoint/interrupt/resume; **beta**, durable storage requires an adapter |

## Choosing an integration

- Start with `core`, `tools`, `session`, and one model provider.
- Add `permission`, `sandbox`, and `guardrails` according to the host app's policy and threat model.
- Add `mcp`, `knowledge`, `trace`, and `workflow` when the product needs those capabilities.
- Use `durable-state` for graph checkpoints; choose a durable checkpointer to resume after process restarts.

`vinhnt-agent` and `vinhnt-webui` are reference applications showing how to assemble packages into a service and client. See the [Reference Product guide](/docs/examples/reference-product).

## Releases and package status

Public packages are versioned/released through the monorepo's Changesets configuration. Each package's `package.json` and changelog are the source of package status; this overview does not replace checking the published version or current beta/deprecation label.
