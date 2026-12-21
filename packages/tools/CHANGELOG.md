# @vinhnt-sdk/tools

## 0.29.2

### Patch Changes

- @vinhnt-sdk/guard@0.29.2
  - @vinhnt-sdk/sandbox@0.29.2
  - @vinhnt-sdk/schema@0.29.2

## 0.29.1

### Patch Changes

- @vinhnt-sdk/guard@0.29.1
  - @vinhnt-sdk/sandbox@0.29.1
  - @vinhnt-sdk/schema@0.29.1

## 0.29.0

### Patch Changes

- @vinhnt-sdk/guard@0.29.0
  - @vinhnt-sdk/sandbox@0.29.0
  - @vinhnt-sdk/schema@0.29.0

## 0.28.1

### Patch Changes

- @vinhnt-sdk/guard@0.28.1
  - @vinhnt-sdk/sandbox@0.28.1
  - @vinhnt-sdk/schema@0.28.1

## 0.28.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/guard@0.28.0
  - @vinhnt-sdk/sandbox@0.28.0
  - @vinhnt-sdk/schema@0.28.0

## 0.27.0

### Patch Changes

- 47649d6: `ToolSaga` rollback hardening: compensations are retried once with backoff, timeout timers are cleared, and `rollbackStep`/`rollbackAll` return a structured `RollbackReport` (`rolledBack` + `failures`) instead of swallowing compensation errors in a log line.
- a139b89: Write-ahead saga: a tool invocation is recorded before execution and its compensation is registered the moment the tool declares it, so a tool that crashes after side effects can still be rolled back. A step is only rolled back when self-correction did not recover it, and rollback failures are surfaced through `RollbackReport` instead of being swallowed.
- Updated dependencies [9caf645]
  - @vinhnt-sdk/sandbox@0.27.0
  - @vinhnt-sdk/guard@0.27.0
  - @vinhnt-sdk/schema@0.27.0

## 0.26.9

### Patch Changes

- @vinhnt-sdk/guard@0.26.9
  - @vinhnt-sdk/sandbox@0.26.9
  - @vinhnt-sdk/schema@0.26.9

## 0.26.8

### Patch Changes

- 61cf265: Security and correctness fixes from the 2026-12-20 review:
  
  - `tools`: `isWithinWorkspace` rejects paths on a different Windows drive (absolute `path.relative` result).
  - `step-executor`: `selfApproving` is honored only for first-party (`metadata.source === "system"`) tools; tool arguments/results and self-correction errors are secret-redacted before being persisted in run events.
  - `lsp`: JSON-RPC framing now parses raw bytes with `Content-Length` (UTF-8 byte length) instead of readline lines that had CRLF stripped.
  - `sandbox`: `createSandbox` defaults to `process` scope (never unisolated `host`); container egress is denied unless `allowNetwork: true`.
  - `durable-state`: `MemoryCheckpointer` honors `checkpointId` and deterministic newest-first listing; `resume()` re-runs the interrupted node and delivers `Command.resume` to `interrupt()`; checkpoint ids are stable on resume.
  - `core`: a run that succeeds by exhausting `maxSteps` resets session state (`isRunning`, messages) like the `end_turn` path; token totals are carried across handoff legs so `run.completed` and returned usage stay cumulative.
  - `knowledge`: peer range bounded to the current major (`workspace:^` instead of an open `>=`).
  - `tools`: `web_fetch` enforces an SSRF policy (http/https only; loopback, private, link-local, CGNAT, metadata and other reserved addresses are blocked on the initial URL and every redirect) unless `allowPrivateNetwork: true`; `.vnt/tools` files are imported only with a SHA-256 pin by default and can no longer shadow built-in tools.
  - `sandbox`: container runs drop all capabilities and set `no-new-privileges`.
  - `step-executor`: self-correction calls go through the same monotonic guards (deny/escalate) as the main path, and corrected tool output is redacted before persistence.
  - `coverage`: `all: true` (untested files count) and a single set of thresholds in `scripts/run-coverage.mjs`.
- Updated dependencies [61cf265]
  - @vinhnt-sdk/sandbox@0.26.8
  - @vinhnt-sdk/guard@0.26.8
  - @vinhnt-sdk/schema@0.26.8

## 0.26.7

### Patch Changes

- @vinhnt-sdk/guard@0.26.7
  - @vinhnt-sdk/sandbox@0.26.7
  - @vinhnt-sdk/schema@0.26.7

## 0.26.6

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.6
  - @vinhnt-sdk/guard@0.26.6
  - @vinhnt-sdk/sandbox@0.26.6

## 0.26.5

### Patch Changes

- Improve model-attempt tracing and OpenAI-compatible wire diagnostics, reject incomplete or malformed model turns, preserve redacted response correlation for guardrail outcomes, and let file-write precondition failures enter self-correction instead of being misclassified as permission denials. Also tighten optional-field handling in durable state results.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.5
  - @vinhnt-sdk/guard@0.26.5
  - @vinhnt-sdk/sandbox@0.26.5

## 0.26.4

### Patch Changes

- Classify read-before-write tracker failures as recoverable tool errors so configured self-correction can read an existing file and retry safely.
- @vinhnt-sdk/guard@0.26.4
  - @vinhnt-sdk/sandbox@0.26.4
  - @vinhnt-sdk/schema@0.26.4

## 0.26.3

### Patch Changes

- @vinhnt-sdk/guard@0.26.3
  - @vinhnt-sdk/sandbox@0.26.3
  - @vinhnt-sdk/schema@0.26.3

## 0.26.2

### Patch Changes

- @vinhnt-sdk/guard@0.26.2
  - @vinhnt-sdk/sandbox@0.26.2
  - @vinhnt-sdk/schema@0.26.2

## 0.26.1

### Patch Changes

- @vinhnt-sdk/guard@0.26.1
  - @vinhnt-sdk/sandbox@0.26.1
  - @vinhnt-sdk/schema@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.0
  - @vinhnt-sdk/guard@0.26.0
  - @vinhnt-sdk/sandbox@0.26.0

## 0.25.3

### Patch Changes

- @vinhnt-sdk/guard@0.25.3
  - @vinhnt-sdk/sandbox@0.25.3
  - @vinhnt-sdk/schema@0.25.3

## 0.25.2

### Patch Changes

- @vinhnt-sdk/guard@0.25.2
  - @vinhnt-sdk/sandbox@0.25.2
  - @vinhnt-sdk/schema@0.25.2

## 0.25.1

### Patch Changes

- @vinhnt-sdk/guard@0.25.1
  - @vinhnt-sdk/sandbox@0.25.1
  - @vinhnt-sdk/schema@0.25.1

## 0.25.0

### Patch Changes

- @vinhnt-sdk/guard@0.25.0
  - @vinhnt-sdk/sandbox@0.25.0
  - @vinhnt-sdk/schema@0.25.0

## 0.24.0

### Patch Changes

- @vinhnt-sdk/guard@0.24.0
  - @vinhnt-sdk/sandbox@0.24.0
  - @vinhnt-sdk/schema@0.24.0

## 0.23.1

### Patch Changes

- 2d6e67e: Thêm trường `label` (tên hiển thị thân thiện, off-wire) cho `ToolDefinition` và tất cả built-in tools (read_file → "Read File", write_file → "Write File", …). WebUI render `label` thay vì wire `name` snake_case; giữ `id`/wire name không đổi khi gọi tool để tránh lỗi `400 invalid_request_error: cannot contain whitespace in its name` từ provider OpenAI-compatible.
- @vinhnt-sdk/guard@0.23.1
  - @vinhnt-sdk/sandbox@0.23.1
  - @vinhnt-sdk/schema@0.23.1

## 0.23.0

### Patch Changes

- @vinhnt-sdk/guard@0.23.0
  - @vinhnt-sdk/sandbox@0.23.0
  - @vinhnt-sdk/schema@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.22.0
  - @vinhnt-sdk/guard@0.22.0
  - @vinhnt-sdk/sandbox@0.22.0

## 0.21.0

### Patch Changes

- @vinhnt-sdk/guard@0.21.0
  - @vinhnt-sdk/sandbox@0.21.0
  - @vinhnt-sdk/schema@0.21.0

## 0.20.0

### Minor Changes

- 0ca6a58: Add a sandboxed `html` component to the generative-UI surface catalog (`ui.surface`). Self-contained HTML widgets are rendered by clients inside an iframe with an opaque origin and injected CSP; scripts only run when `allowScripts` is set. `render_ui` validates the 120k HTML size cap and height range.

### Patch Changes

- Updated dependencies [0ca6a58]
  - @vinhnt-sdk/schema@0.20.0
  - @vinhnt-sdk/guard@0.20.0
  - @vinhnt-sdk/sandbox@0.20.0

## 0.19.0

### Minor Changes

- b476bec: Add MCP-style elicitation (structured human input) as a first-class HITL flow.
  
  - New durable events `elicitation.requested` / `elicitation.replied` plus
    `ElicitationRequestedData` / `ElicitationRepliedData` schemas and a flat,
    client-safe `ElicitationFieldSchema` (string/number/integer/boolean).
  - New `elicit` built-in tool (`createElicitTool`) and `ElicitationStore` /
    `InMemoryElicitationStore` seam; the kernel wires it via
    `elicitations: { elicitStore, elicitTimeoutMs }` and `ctx.askElicitation`.
  - The tool accepts `{ message, requestedSchema }` (form mode) or
    `{ message, mode: "url", url }` and returns
    `{ action: "accept" | "decline" | "cancel", content? }`.

### Patch Changes

- Updated dependencies [b476bec]
  - @vinhnt-sdk/schema@0.19.0
  - @vinhnt-sdk/guard@0.19.0
  - @vinhnt-sdk/sandbox@0.19.0

## 0.18.0

### Minor Changes

- d9a75b9: Add an interactive `actions` component to the generative-UI catalog so surfaces
  can render clickable buttons that send a choice back to the agent.
  
  - `schema`: `UiSurfaceComponent` gains a `{ type: "actions", items }` variant +
    `UiSurfaceActionItem` (`{ id, label, tone?, value? }`) with matching Zod
    (`UiSurfaceActionItemSchema`, updated `UiSurfaceComponentSchema`).
  - `tools`: `render_ui` documents and validates the new `actions` component.
  
  The component is declarative only — clicking a button makes the client emit a
  `ui.action` message (`surfaceId` + action `id` + optional `value`); no code is
  ever evaluated.

### Patch Changes

- Updated dependencies [d9a75b9]
  - @vinhnt-sdk/schema@0.18.0
  - @vinhnt-sdk/guard@0.18.0
  - @vinhnt-sdk/sandbox@0.18.0

## 0.17.0

### Minor Changes

- ffbffa5: Add the `ui.surface` generative-UI vertical: a durable, approved-catalog surface
  contract (`UiSurface` + `UiSurfaceComponent` schemas/types), the `ui.surface`
  event, `ToolContext.presentSurface`, and the built-in `render_ui` tool. The SDK
  only defines the contract + tool — consumers render against their own catalog
  (no code is ever evaluated).

### Patch Changes

- Updated dependencies [ffbffa5]
  - @vinhnt-sdk/schema@0.17.0
  - @vinhnt-sdk/guard@0.17.0
  - @vinhnt-sdk/sandbox@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [8401a47]
  - @vinhnt-sdk/schema@0.16.0
  - @vinhnt-sdk/guard@0.16.0
  - @vinhnt-sdk/sandbox@0.16.0

## 0.15.0

### Minor Changes

- Add a durable plan-approval (HITL) vertical: `plan.requested` / `plan.replied` events, the `submit_plan` tool + `PlanApprovalStore` in `@vinhnt-sdk/tools`, `ctx.askPlan` in `@vinhnt-sdk/step-executor`, and `AgentKernelConfig.plans` wiring in `@vinhnt-sdk/core`. The agent can present a plan and block until the user approves, requests changes, or cancels.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.15.0
  - @vinhnt-sdk/guard@0.15.0
  - @vinhnt-sdk/sandbox@0.15.0

## 0.14.0

### Minor Changes

- 83d6536: Permission replies can carry a user-supplied reason (additive, non-breaking).
  
  - `schema`: new `ApprovalReply { reply, reason? }` type; `permission.replied` event data gains an optional `reason`.
  - `permission`: `ApprovalStore.awaitReplyWithReason?()` (optional) and `resolveRequest(id, reply, reason?)`; `InMemoryApprovalStore` records and returns the reason. `awaitReply` keeps returning the decision only.
  - `tools`: `ToolContext.ask` input gains an optional `onReply(reply, reason?)` observer so hosts can read feedback without changing the return type.
  - `step-executor`: `PermissionGate.askForTool` accepts `onReply`; the reject reason is emitted on `permission.replied` and fed back to the model in the rejection tool result.

### Patch Changes

- Updated dependencies [83d6536]
  - @vinhnt-sdk/schema@0.14.0
  - @vinhnt-sdk/guard@0.14.0
  - @vinhnt-sdk/sandbox@0.14.0

## 0.13.0

### Minor Changes

- 5b3ecb6: feat(tools): human-in-the-loop `question` tool — durable `question.requested` / `question.replied` events, injectable `QuestionStore` (+ `InMemoryQuestionStore`), and `ToolContext.askQuestion` for block-await-resume. The `question` tool now supports a 1–4 item batch form and resumes the run with the store reply; wire it via `AgentKernel` config `questions.questionStore`.

### Patch Changes

- Updated dependencies [5b3ecb6]
  - @vinhnt-sdk/schema@0.13.0
  - @vinhnt-sdk/guard@0.13.0
  - @vinhnt-sdk/sandbox@0.13.0

## 0.12.0

### Minor Changes

- Add live task-list support: durable `todo.updated` event (full snapshot),
  injectable `TodoStore` / `InMemoryTodoStore`, and a rewritten `todowrite` tool
  that supports whole-list replace, `activeForm`, preserved ordering, a single
  in-progress invariant, and full-snapshot return on every call.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.12.0
  - @vinhnt-sdk/guard@0.12.0
  - @vinhnt-sdk/sandbox@0.12.0

## 0.11.0

### Minor Changes

- a9286a9: Hardening batch P5.10/P5.11 + Phase 6/7 (2026-10-11 → 2026-10-13), aligned by
  the `fixed: ["@vinhnt-sdk/*"]` changesets group.
  
  - **Features**: prompt-cache request shaping (`cache_control` / `prompt_cache_key`); per-step file snapshot → undo (opt-in `fileSnapshot`); permission modes (`default`/`acceptEdits`/`plan`/`bypass`/`auto`) + risk classifier + `PreCompact`/`SessionEnd` hooks; OTel `gen_ai.*` run tracing (opt-in OTLP); session event replay, `SerializedRunState` resume + session fork; `apply_patch` structured `*** Begin Patch` grammar; container sandbox backend (Docker, `--network none`); auto-memory + `MemoryService` search; MCP server dispatch + stdio server; workflow agent graphs; **new package `@vinhnt-sdk/tools-browser`** (browser/image-gen tools, driver-injected); A2A v1.0 Agent Card discovery (`/.well-known/agent-card.json`, ETag/304).
  - **Breaking (barrel/API hygiene, P5.9/P5.11)**: ~78 dead exports removed from package barrels; `@vinhnt-sdk/provider-spec` deleted; `plugin/npm-loader` removed from the SDK (library must not run `npm install`); `define-tool.ts` `any` types replaced with structural interfaces.
  - **Infra**: `scripts/check-docs-exports.mjs` + `scripts/check-dead-exports.mjs --gate` wired into `npm run lint`; AGENTS.md accuracy (22 packages).

### Patch Changes

- Updated dependencies [a9286a9]
  - @vinhnt-sdk/guard@0.11.0
  - @vinhnt-sdk/sandbox@0.11.0
  - @vinhnt-sdk/schema@0.11.0

## 0.1.1-beta.0

### Minor Changes

- Refactor to minimal library architecture (9 packages)

  - Extracted `@vinhnt-sdk/security` from core (prompt injection protection, secret redaction)
  - Extracted `@vinhnt-sdk/knowledge` from core (memory, context compression, learning engine)
  - Extracted `@vinhnt-sdk/tools` from core (file, shell, git, web, search tools)
  - Moved model types (`ChatMessage`, `ModelProvider`, `ModelRequest`, etc.) to `@vinhnt-sdk/schema`
  - Added `ToolDefinitionLike` interface to schema for cross-package typing
  - Added `ConversationCompactor`, `SessionStore`, `RunEventStore` interfaces to schema
  - Updated `ModelProvider` interface: added `provider` (required), `capabilities`, required `stream()`
  - Added `ModelCapabilities` interface for feature flags
  - Added `temperature`, `topP`, `stopSequences`, `providerOptions` to `ModelRequest`
  - Fixed LSP Windows-only `where` command (now cross-platform)
  - Fixed RAG Voyage hardcoded URL (added `baseUrl` config option)
  - Core re-exports all extracted packages for backward compatibility

### Patch Changes

- Major refactor: split core into tools/knowledge/security packages, remove non-library packages, fix all hardcoded data violations.
- Updated dependencies
  - @vinhnt-sdk/schema@0.1.1-beta.0
  - @vinhnt-sdk/core@0.1.1-beta.0
  - @vinhnt-sdk/security@0.1.1-beta.0
