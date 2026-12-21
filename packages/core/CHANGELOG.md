# @vinhnt-sdk/core

## 0.29.2

### Patch Changes

- 083964b: Parallel sub-agent results now name the agent on every line (`[OK] <agentId>: …` / `[ERROR] <agentId> failed: …`) and failures are logged with `getLogger().warn`. Previously a failed child returned a bare `[ERROR] …` string that a model could summarize away as success.
- @vinhnt-sdk/event@0.29.2
  - @vinhnt-sdk/guard@0.29.2
  - @vinhnt-sdk/knowledge@0.29.2
  - @vinhnt-sdk/llm@0.29.2
  - @vinhnt-sdk/permission@0.29.2
  - @vinhnt-sdk/sandbox@0.29.2
  - @vinhnt-sdk/schema@0.29.2
  - @vinhnt-sdk/session@0.29.2
  - @vinhnt-sdk/step-executor@0.29.2
  - @vinhnt-sdk/tools@0.29.2
  - @vinhnt-sdk/trace@0.29.2

## 0.29.1

### Patch Changes

- a06204e: Raise the default tool-output budget from 500 to 4 000 chars in `ContextBudget` (and the matching `ContextCompressor` default). 500 chars (~125 tokens) forced models to re-call tools to see the rest of a result, inflating both steps and cost; 4k keeps a useful result in one shot without dominating the window.
- Updated dependencies [fa5e9cc]
- Updated dependencies [67d4b4a]
- Updated dependencies [a06204e]
- Updated dependencies [a267a3f]
  - @vinhnt-sdk/step-executor@0.29.1
  - @vinhnt-sdk/knowledge@0.29.1
  - @vinhnt-sdk/permission@0.29.1
  - @vinhnt-sdk/event@0.29.1
  - @vinhnt-sdk/guard@0.29.1
  - @vinhnt-sdk/llm@0.29.1
  - @vinhnt-sdk/sandbox@0.29.1
  - @vinhnt-sdk/schema@0.29.1
  - @vinhnt-sdk/session@0.29.1
  - @vinhnt-sdk/tools@0.29.1
  - @vinhnt-sdk/trace@0.29.1

## 0.29.0

### Patch Changes

- 0505b14: `run.started` now includes the effective `maxSteps`. The event schema already had the field, but the emitter omitted it, so step-limit failures were not debuggable from the run log.
- Updated dependencies [df8bb37]
  - @vinhnt-sdk/knowledge@0.29.0
  - @vinhnt-sdk/event@0.29.0
  - @vinhnt-sdk/guard@0.29.0
  - @vinhnt-sdk/llm@0.29.0
  - @vinhnt-sdk/permission@0.29.0
  - @vinhnt-sdk/sandbox@0.29.0
  - @vinhnt-sdk/schema@0.29.0
  - @vinhnt-sdk/session@0.29.0
  - @vinhnt-sdk/step-executor@0.29.0
  - @vinhnt-sdk/tools@0.29.0
  - @vinhnt-sdk/trace@0.29.0

## 0.28.1

### Patch Changes

- d604787: Compaction trigger now honors `ContextBudget.maxContextTokens` (the documented compaction budget) instead of only the provider context window, so lowering the budget actually enables compaction. Added a unit test for both the budget and provider-window paths.
- Updated dependencies [b8df4d6]
  - @vinhnt-sdk/step-executor@0.28.1
  - @vinhnt-sdk/event@0.28.1
  - @vinhnt-sdk/guard@0.28.1
  - @vinhnt-sdk/knowledge@0.28.1
  - @vinhnt-sdk/llm@0.28.1
  - @vinhnt-sdk/permission@0.28.1
  - @vinhnt-sdk/sandbox@0.28.1
  - @vinhnt-sdk/schema@0.28.1
  - @vinhnt-sdk/session@0.28.1
  - @vinhnt-sdk/tools@0.28.1
  - @vinhnt-sdk/trace@0.28.1

## 0.28.0

### Minor Changes

- Consolidate the package set from 23 to 18 publishable packages (API of the removed packages is re-exported by their new home):
  
  - `workflow` primitives now live in `@vinhnt-sdk/core` (`core/src/workflow/primitives.ts`).
  - `plugin` registry + `definePlugin` now live in `@vinhnt-sdk/core` (`core/src/plugin/registry.ts`).
  - `guardrails` tripwires now live in `@vinhnt-sdk/guard` (`guard/src/guardrails.ts`).
  - `security` was already a shim over `guard` and is removed.
  - `test-utils` stays a private dev-only workspace package (never published again).
  
  `@vinhnt-sdk/{workflow,plugin,security,guardrails}` will be npm-deprecated pointing at their replacement. Migration is import-only for consumers.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/guard@0.28.0
  - @vinhnt-sdk/sandbox@0.28.0
  - @vinhnt-sdk/session@0.28.0
  - @vinhnt-sdk/step-executor@0.28.0
  - @vinhnt-sdk/tools@0.28.0
  - @vinhnt-sdk/llm@0.28.0
  - @vinhnt-sdk/event@0.28.0
  - @vinhnt-sdk/knowledge@0.28.0
  - @vinhnt-sdk/permission@0.28.0
  - @vinhnt-sdk/schema@0.28.0
  - @vinhnt-sdk/trace@0.28.0

## 0.27.0

### Patch Changes

- Updated dependencies [47649d6]
- Updated dependencies [9caf645]
- Updated dependencies [a139b89]
  - @vinhnt-sdk/tools@0.27.0
  - @vinhnt-sdk/sandbox@0.27.0
  - @vinhnt-sdk/step-executor@0.27.0
  - @vinhnt-sdk/llm@0.27.0
  - @vinhnt-sdk/event@0.27.0
  - @vinhnt-sdk/guard@0.27.0
  - @vinhnt-sdk/guardrails@0.27.0
  - @vinhnt-sdk/knowledge@0.27.0
  - @vinhnt-sdk/permission@0.27.0
  - @vinhnt-sdk/schema@0.27.0
  - @vinhnt-sdk/session@0.27.0
  - @vinhnt-sdk/trace@0.27.0
  - @vinhnt-sdk/workflow@0.27.0

## 0.26.9

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/permission@0.26.9
  - @vinhnt-sdk/step-executor@0.26.9
  - @vinhnt-sdk/event@0.26.9
  - @vinhnt-sdk/guard@0.26.9
  - @vinhnt-sdk/guardrails@0.26.9
  - @vinhnt-sdk/knowledge@0.26.9
  - @vinhnt-sdk/llm@0.26.9
  - @vinhnt-sdk/sandbox@0.26.9
  - @vinhnt-sdk/schema@0.26.9
  - @vinhnt-sdk/session@0.26.9
  - @vinhnt-sdk/tools@0.26.9
  - @vinhnt-sdk/trace@0.26.9
  - @vinhnt-sdk/workflow@0.26.9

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
  - @vinhnt-sdk/tools@0.26.8
  - @vinhnt-sdk/step-executor@0.26.8
  - @vinhnt-sdk/sandbox@0.26.8
  - @vinhnt-sdk/knowledge@0.26.8
  - @vinhnt-sdk/llm@0.26.8
  - @vinhnt-sdk/event@0.26.8
  - @vinhnt-sdk/guard@0.26.8
  - @vinhnt-sdk/guardrails@0.26.8
  - @vinhnt-sdk/permission@0.26.8
  - @vinhnt-sdk/schema@0.26.8
  - @vinhnt-sdk/session@0.26.8
  - @vinhnt-sdk/trace@0.26.8
  - @vinhnt-sdk/workflow@0.26.8

## 0.26.7

### Patch Changes

- Reject empty provider-filtered turns instead of completing runs successfully, record filtered response outcomes, and improve prerequisite-aware tool repair guidance.
- Updated dependencies
  - @vinhnt-sdk/llm@0.26.7
  - @vinhnt-sdk/step-executor@0.26.7
  - @vinhnt-sdk/event@0.26.7
  - @vinhnt-sdk/guard@0.26.7
  - @vinhnt-sdk/guardrails@0.26.7
  - @vinhnt-sdk/knowledge@0.26.7
  - @vinhnt-sdk/permission@0.26.7
  - @vinhnt-sdk/sandbox@0.26.7
  - @vinhnt-sdk/schema@0.26.7
  - @vinhnt-sdk/session@0.26.7
  - @vinhnt-sdk/tools@0.26.7
  - @vinhnt-sdk/trace@0.26.7
  - @vinhnt-sdk/workflow@0.26.7

## 0.26.6

### Patch Changes

- Prevent false-success when an agent promises a file action without a successful tool result, correlate each model attempt with its terminal outcome, and make full request snapshots configurable while preserving existing SDK defaults.
- Updated dependencies
  - @vinhnt-sdk/llm@0.26.6
  - @vinhnt-sdk/schema@0.26.6
  - @vinhnt-sdk/step-executor@0.26.6
  - @vinhnt-sdk/event@0.26.6
  - @vinhnt-sdk/guard@0.26.6
  - @vinhnt-sdk/guardrails@0.26.6
  - @vinhnt-sdk/knowledge@0.26.6
  - @vinhnt-sdk/permission@0.26.6
  - @vinhnt-sdk/sandbox@0.26.6
  - @vinhnt-sdk/session@0.26.6
  - @vinhnt-sdk/tools@0.26.6
  - @vinhnt-sdk/trace@0.26.6
  - @vinhnt-sdk/workflow@0.26.6

## 0.26.5

### Patch Changes

- Improve model-attempt tracing and OpenAI-compatible wire diagnostics, reject incomplete or malformed model turns, preserve redacted response correlation for guardrail outcomes, and let file-write precondition failures enter self-correction instead of being misclassified as permission denials. Also tighten optional-field handling in durable state results.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.5
  - @vinhnt-sdk/llm@0.26.5
  - @vinhnt-sdk/step-executor@0.26.5
  - @vinhnt-sdk/tools@0.26.5
  - @vinhnt-sdk/event@0.26.5
  - @vinhnt-sdk/guard@0.26.5
  - @vinhnt-sdk/guardrails@0.26.5
  - @vinhnt-sdk/knowledge@0.26.5
  - @vinhnt-sdk/permission@0.26.5
  - @vinhnt-sdk/sandbox@0.26.5
  - @vinhnt-sdk/session@0.26.5
  - @vinhnt-sdk/trace@0.26.5
  - @vinhnt-sdk/workflow@0.26.5

## 0.26.4

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/tools@0.26.4
  - @vinhnt-sdk/llm@0.26.4
  - @vinhnt-sdk/step-executor@0.26.4
  - @vinhnt-sdk/event@0.26.4
  - @vinhnt-sdk/guard@0.26.4
  - @vinhnt-sdk/guardrails@0.26.4
  - @vinhnt-sdk/knowledge@0.26.4
  - @vinhnt-sdk/permission@0.26.4
  - @vinhnt-sdk/sandbox@0.26.4
  - @vinhnt-sdk/schema@0.26.4
  - @vinhnt-sdk/session@0.26.4
  - @vinhnt-sdk/trace@0.26.4
  - @vinhnt-sdk/workflow@0.26.4

## 0.26.3

### Patch Changes

- Use a provider-neutral upstream finish reason in redacted diagnostics for rejected model responses.
- @vinhnt-sdk/event@0.26.3
  - @vinhnt-sdk/guard@0.26.3
  - @vinhnt-sdk/guardrails@0.26.3
  - @vinhnt-sdk/knowledge@0.26.3
  - @vinhnt-sdk/llm@0.26.3
  - @vinhnt-sdk/permission@0.26.3
  - @vinhnt-sdk/sandbox@0.26.3
  - @vinhnt-sdk/schema@0.26.3
  - @vinhnt-sdk/session@0.26.3
  - @vinhnt-sdk/step-executor@0.26.3
  - @vinhnt-sdk/tools@0.26.3
  - @vinhnt-sdk/trace@0.26.3
  - @vinhnt-sdk/workflow@0.26.3

## 0.26.2

### Patch Changes

- Republish the SDK patch with redacted diagnostics for rejected provider responses. npm left several `0.26.1` package versions unavailable after publish staging, so the fixed package group needs a fresh patch version for consumers.
- @vinhnt-sdk/event@0.26.2
  - @vinhnt-sdk/guard@0.26.2
  - @vinhnt-sdk/guardrails@0.26.2
  - @vinhnt-sdk/knowledge@0.26.2
  - @vinhnt-sdk/llm@0.26.2
  - @vinhnt-sdk/permission@0.26.2
  - @vinhnt-sdk/sandbox@0.26.2
  - @vinhnt-sdk/schema@0.26.2
  - @vinhnt-sdk/session@0.26.2
  - @vinhnt-sdk/step-executor@0.26.2
  - @vinhnt-sdk/tools@0.26.2
  - @vinhnt-sdk/trace@0.26.2
  - @vinhnt-sdk/workflow@0.26.2

## 0.26.1

### Patch Changes

- Persist redacted `llm.response` diagnostics when output guardrails defer response events and the model returns a failed or incomplete finish reason. Correlation, usage, provider finish-reason metadata, and tool-call count remain available without storing rejected response content or arguments.
- @vinhnt-sdk/event@0.26.1
  - @vinhnt-sdk/guard@0.26.1
  - @vinhnt-sdk/guardrails@0.26.1
  - @vinhnt-sdk/knowledge@0.26.1
  - @vinhnt-sdk/llm@0.26.1
  - @vinhnt-sdk/permission@0.26.1
  - @vinhnt-sdk/sandbox@0.26.1
  - @vinhnt-sdk/schema@0.26.1
  - @vinhnt-sdk/session@0.26.1
  - @vinhnt-sdk/step-executor@0.26.1
  - @vinhnt-sdk/tools@0.26.1
  - @vinhnt-sdk/trace@0.26.1
  - @vinhnt-sdk/workflow@0.26.1

## 0.26.0

### Patch Changes

- Add correlated model-call attempt telemetry with phase and token-budget diagnostics, expose SDK call metadata to provider wire callbacks without serializing it upstream, keep output-guardrail responses redacted but correlated, cap streaming thinking with `thinkingBudget`, and prevent truncated or malformed model responses or partial tool calls from being treated as successful.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.0
  - @vinhnt-sdk/llm@0.26.0
  - @vinhnt-sdk/event@0.26.0
  - @vinhnt-sdk/guard@0.26.0
  - @vinhnt-sdk/guardrails@0.26.0
  - @vinhnt-sdk/knowledge@0.26.0
  - @vinhnt-sdk/permission@0.26.0
  - @vinhnt-sdk/sandbox@0.26.0
  - @vinhnt-sdk/session@0.26.0
  - @vinhnt-sdk/step-executor@0.26.0
  - @vinhnt-sdk/tools@0.26.0
  - @vinhnt-sdk/trace@0.26.0
  - @vinhnt-sdk/workflow@0.26.0

## 0.25.3

### Patch Changes

- Treat model responses with an error finish reason as failed runs instead of successful no-tool completions.
- @vinhnt-sdk/event@0.25.3
  - @vinhnt-sdk/guard@0.25.3
  - @vinhnt-sdk/guardrails@0.25.3
  - @vinhnt-sdk/knowledge@0.25.3
  - @vinhnt-sdk/llm@0.25.3
  - @vinhnt-sdk/permission@0.25.3
  - @vinhnt-sdk/sandbox@0.25.3
  - @vinhnt-sdk/schema@0.25.3
  - @vinhnt-sdk/session@0.25.3
  - @vinhnt-sdk/step-executor@0.25.3
  - @vinhnt-sdk/tools@0.25.3
  - @vinhnt-sdk/trace@0.25.3
  - @vinhnt-sdk/workflow@0.25.3

## 0.25.2

### Patch Changes

- @vinhnt-sdk/event@0.25.2
  - @vinhnt-sdk/guard@0.25.2
  - @vinhnt-sdk/guardrails@0.25.2
  - @vinhnt-sdk/knowledge@0.25.2
  - @vinhnt-sdk/llm@0.25.2
  - @vinhnt-sdk/permission@0.25.2
  - @vinhnt-sdk/sandbox@0.25.2
  - @vinhnt-sdk/schema@0.25.2
  - @vinhnt-sdk/session@0.25.2
  - @vinhnt-sdk/step-executor@0.25.2
  - @vinhnt-sdk/tools@0.25.2
  - @vinhnt-sdk/trace@0.25.2
  - @vinhnt-sdk/workflow@0.25.2

## 0.25.1

### Patch Changes

- @vinhnt-sdk/event@0.25.1
  - @vinhnt-sdk/guard@0.25.1
  - @vinhnt-sdk/guardrails@0.25.1
  - @vinhnt-sdk/knowledge@0.25.1
  - @vinhnt-sdk/llm@0.25.1
  - @vinhnt-sdk/permission@0.25.1
  - @vinhnt-sdk/sandbox@0.25.1
  - @vinhnt-sdk/schema@0.25.1
  - @vinhnt-sdk/session@0.25.1
  - @vinhnt-sdk/step-executor@0.25.1
  - @vinhnt-sdk/tools@0.25.1
  - @vinhnt-sdk/trace@0.25.1
  - @vinhnt-sdk/workflow@0.25.1

## 0.25.0

### Patch Changes

- @vinhnt-sdk/event@0.25.0
  - @vinhnt-sdk/guard@0.25.0
  - @vinhnt-sdk/guardrails@0.25.0
  - @vinhnt-sdk/knowledge@0.25.0
  - @vinhnt-sdk/llm@0.25.0
  - @vinhnt-sdk/permission@0.25.0
  - @vinhnt-sdk/sandbox@0.25.0
  - @vinhnt-sdk/schema@0.25.0
  - @vinhnt-sdk/session@0.25.0
  - @vinhnt-sdk/step-executor@0.25.0
  - @vinhnt-sdk/tools@0.25.0
  - @vinhnt-sdk/trace@0.25.0
  - @vinhnt-sdk/workflow@0.25.0

## 0.24.0

### Patch Changes

- @vinhnt-sdk/event@0.24.0
  - @vinhnt-sdk/guard@0.24.0
  - @vinhnt-sdk/guardrails@0.24.0
  - @vinhnt-sdk/knowledge@0.24.0
  - @vinhnt-sdk/llm@0.24.0
  - @vinhnt-sdk/permission@0.24.0
  - @vinhnt-sdk/sandbox@0.24.0
  - @vinhnt-sdk/schema@0.24.0
  - @vinhnt-sdk/session@0.24.0
  - @vinhnt-sdk/step-executor@0.24.0
  - @vinhnt-sdk/tools@0.24.0
  - @vinhnt-sdk/trace@0.24.0
  - @vinhnt-sdk/workflow@0.24.0

## 0.23.1

### Patch Changes

- Updated dependencies [2d6e67e]
  - @vinhnt-sdk/tools@0.23.1
  - @vinhnt-sdk/llm@0.23.1
  - @vinhnt-sdk/step-executor@0.23.1
  - @vinhnt-sdk/event@0.23.1
  - @vinhnt-sdk/guard@0.23.1
  - @vinhnt-sdk/guardrails@0.23.1
  - @vinhnt-sdk/knowledge@0.23.1
  - @vinhnt-sdk/permission@0.23.1
  - @vinhnt-sdk/sandbox@0.23.1
  - @vinhnt-sdk/schema@0.23.1
  - @vinhnt-sdk/session@0.23.1
  - @vinhnt-sdk/trace@0.23.1
  - @vinhnt-sdk/workflow@0.23.1

## 0.23.0

### Patch Changes

- @vinhnt-sdk/event@0.23.0
  - @vinhnt-sdk/guard@0.23.0
  - @vinhnt-sdk/guardrails@0.23.0
  - @vinhnt-sdk/knowledge@0.23.0
  - @vinhnt-sdk/llm@0.23.0
  - @vinhnt-sdk/permission@0.23.0
  - @vinhnt-sdk/sandbox@0.23.0
  - @vinhnt-sdk/schema@0.23.0
  - @vinhnt-sdk/session@0.23.0
  - @vinhnt-sdk/step-executor@0.23.0
  - @vinhnt-sdk/tools@0.23.0
  - @vinhnt-sdk/trace@0.23.0
  - @vinhnt-sdk/workflow@0.23.0

## 0.22.0

### Minor Changes

- Add durable sub-agent run contracts, scoped memory, manual compaction, and MCP governance.
  
  - Run events carry `parentRunId`/`subAgent`, and the kernel can execute and settle sub-agent runs under a shared run tree.
  - Memory entries support scopes (workspace/project/session/user) with bounded recall and migration-safe session state.
  - Manual compaction and guardrail rejection are covered by kernel tests.
  - MCP tool mapping and governance filters are enforced at the provider boundary.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.22.0
  - @vinhnt-sdk/knowledge@0.22.0
  - @vinhnt-sdk/llm@0.22.0
  - @vinhnt-sdk/session@0.22.0
  - @vinhnt-sdk/event@0.22.0
  - @vinhnt-sdk/guard@0.22.0
  - @vinhnt-sdk/guardrails@0.22.0
  - @vinhnt-sdk/permission@0.22.0
  - @vinhnt-sdk/sandbox@0.22.0
  - @vinhnt-sdk/step-executor@0.22.0
  - @vinhnt-sdk/tools@0.22.0
  - @vinhnt-sdk/trace@0.22.0
  - @vinhnt-sdk/workflow@0.22.0

## 0.21.0

### Minor Changes

- add6cda: Answer steering inputs admitted during a run's final step before the run settles, and stop replaying pending inputs twice.
  
  - `RunStateMachine.hasPendingInputs()` exposes the buffered input queue.
  - The run loop continues for one more step when a step completes with pending inputs (bounded by `maxSteps`), so the steer is answered by the run that admitted it.
  - `AgentKernel.sendInput()` returns `false` once the run is no longer live, letting callers fall back instead of reporting a false acceptance.
  - `loadSessionHistory()` excludes admitted-but-un-promoted inputs; the kernel's pending-input hydration is their single delivery path.

### Patch Changes

- Updated dependencies [add6cda]
  - @vinhnt-sdk/session@0.21.0
  - @vinhnt-sdk/step-executor@0.21.0
  - @vinhnt-sdk/event@0.21.0
  - @vinhnt-sdk/guard@0.21.0
  - @vinhnt-sdk/guardrails@0.21.0
  - @vinhnt-sdk/knowledge@0.21.0
  - @vinhnt-sdk/llm@0.21.0
  - @vinhnt-sdk/permission@0.21.0
  - @vinhnt-sdk/sandbox@0.21.0
  - @vinhnt-sdk/schema@0.21.0
  - @vinhnt-sdk/tools@0.21.0
  - @vinhnt-sdk/trace@0.21.0
  - @vinhnt-sdk/workflow@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [0ca6a58]
  - @vinhnt-sdk/schema@0.20.0
  - @vinhnt-sdk/tools@0.20.0
  - @vinhnt-sdk/event@0.20.0
  - @vinhnt-sdk/guard@0.20.0
  - @vinhnt-sdk/guardrails@0.20.0
  - @vinhnt-sdk/knowledge@0.20.0
  - @vinhnt-sdk/llm@0.20.0
  - @vinhnt-sdk/permission@0.20.0
  - @vinhnt-sdk/sandbox@0.20.0
  - @vinhnt-sdk/session@0.20.0
  - @vinhnt-sdk/step-executor@0.20.0
  - @vinhnt-sdk/trace@0.20.0
  - @vinhnt-sdk/workflow@0.20.0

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
  - @vinhnt-sdk/event@0.19.0
  - @vinhnt-sdk/tools@0.19.0
  - @vinhnt-sdk/step-executor@0.19.0
  - @vinhnt-sdk/trace@0.19.0
  - @vinhnt-sdk/guard@0.19.0
  - @vinhnt-sdk/guardrails@0.19.0
  - @vinhnt-sdk/knowledge@0.19.0
  - @vinhnt-sdk/llm@0.19.0
  - @vinhnt-sdk/permission@0.19.0
  - @vinhnt-sdk/sandbox@0.19.0
  - @vinhnt-sdk/session@0.19.0
  - @vinhnt-sdk/workflow@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d9a75b9]
  - @vinhnt-sdk/schema@0.18.0
  - @vinhnt-sdk/tools@0.18.0
  - @vinhnt-sdk/event@0.18.0
  - @vinhnt-sdk/guard@0.18.0
  - @vinhnt-sdk/guardrails@0.18.0
  - @vinhnt-sdk/knowledge@0.18.0
  - @vinhnt-sdk/llm@0.18.0
  - @vinhnt-sdk/permission@0.18.0
  - @vinhnt-sdk/sandbox@0.18.0
  - @vinhnt-sdk/session@0.18.0
  - @vinhnt-sdk/step-executor@0.18.0
  - @vinhnt-sdk/trace@0.18.0
  - @vinhnt-sdk/workflow@0.18.0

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
  - @vinhnt-sdk/event@0.17.0
  - @vinhnt-sdk/tools@0.17.0
  - @vinhnt-sdk/step-executor@0.17.0
  - @vinhnt-sdk/guard@0.17.0
  - @vinhnt-sdk/guardrails@0.17.0
  - @vinhnt-sdk/knowledge@0.17.0
  - @vinhnt-sdk/llm@0.17.0
  - @vinhnt-sdk/permission@0.17.0
  - @vinhnt-sdk/sandbox@0.17.0
  - @vinhnt-sdk/session@0.17.0
  - @vinhnt-sdk/trace@0.17.0
  - @vinhnt-sdk/workflow@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [8401a47]
  - @vinhnt-sdk/schema@0.16.0
  - @vinhnt-sdk/step-executor@0.16.0
  - @vinhnt-sdk/event@0.16.0
  - @vinhnt-sdk/guard@0.16.0
  - @vinhnt-sdk/guardrails@0.16.0
  - @vinhnt-sdk/knowledge@0.16.0
  - @vinhnt-sdk/llm@0.16.0
  - @vinhnt-sdk/permission@0.16.0
  - @vinhnt-sdk/sandbox@0.16.0
  - @vinhnt-sdk/session@0.16.0
  - @vinhnt-sdk/tools@0.16.0
  - @vinhnt-sdk/trace@0.16.0
  - @vinhnt-sdk/workflow@0.16.0

## 0.15.0

### Minor Changes

- Add a durable plan-approval (HITL) vertical: `plan.requested` / `plan.replied` events, the `submit_plan` tool + `PlanApprovalStore` in `@vinhnt-sdk/tools`, `ctx.askPlan` in `@vinhnt-sdk/step-executor`, and `AgentKernelConfig.plans` wiring in `@vinhnt-sdk/core`. The agent can present a plan and block until the user approves, requests changes, or cancels.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.15.0
  - @vinhnt-sdk/event@0.15.0
  - @vinhnt-sdk/tools@0.15.0
  - @vinhnt-sdk/step-executor@0.15.0
  - @vinhnt-sdk/trace@0.15.0
  - @vinhnt-sdk/guard@0.15.0
  - @vinhnt-sdk/guardrails@0.15.0
  - @vinhnt-sdk/knowledge@0.15.0
  - @vinhnt-sdk/llm@0.15.0
  - @vinhnt-sdk/permission@0.15.0
  - @vinhnt-sdk/sandbox@0.15.0
  - @vinhnt-sdk/session@0.15.0
  - @vinhnt-sdk/workflow@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [83d6536]
  - @vinhnt-sdk/schema@0.14.0
  - @vinhnt-sdk/permission@0.14.0
  - @vinhnt-sdk/step-executor@0.14.0
  - @vinhnt-sdk/tools@0.14.0
  - @vinhnt-sdk/event@0.14.0
  - @vinhnt-sdk/guard@0.14.0
  - @vinhnt-sdk/guardrails@0.14.0
  - @vinhnt-sdk/knowledge@0.14.0
  - @vinhnt-sdk/llm@0.14.0
  - @vinhnt-sdk/sandbox@0.14.0
  - @vinhnt-sdk/session@0.14.0
  - @vinhnt-sdk/trace@0.14.0
  - @vinhnt-sdk/workflow@0.14.0

## 0.13.0

### Minor Changes

- 5b3ecb6: feat(tools): human-in-the-loop `question` tool — durable `question.requested` / `question.replied` events, injectable `QuestionStore` (+ `InMemoryQuestionStore`), and `ToolContext.askQuestion` for block-await-resume. The `question` tool now supports a 1–4 item batch form and resumes the run with the store reply; wire it via `AgentKernel` config `questions.questionStore`.

### Patch Changes

- Updated dependencies [5b3ecb6]
  - @vinhnt-sdk/tools@0.13.0
  - @vinhnt-sdk/schema@0.13.0
  - @vinhnt-sdk/event@0.13.0
  - @vinhnt-sdk/step-executor@0.13.0
  - @vinhnt-sdk/llm@0.13.0
  - @vinhnt-sdk/guard@0.13.0
  - @vinhnt-sdk/guardrails@0.13.0
  - @vinhnt-sdk/knowledge@0.13.0
  - @vinhnt-sdk/permission@0.13.0
  - @vinhnt-sdk/sandbox@0.13.0
  - @vinhnt-sdk/session@0.13.0
  - @vinhnt-sdk/trace@0.13.0
  - @vinhnt-sdk/workflow@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.12.0
  - @vinhnt-sdk/event@0.12.0
  - @vinhnt-sdk/tools@0.12.0
  - @vinhnt-sdk/guard@0.12.0
  - @vinhnt-sdk/guardrails@0.12.0
  - @vinhnt-sdk/knowledge@0.12.0
  - @vinhnt-sdk/llm@0.12.0
  - @vinhnt-sdk/permission@0.12.0
  - @vinhnt-sdk/sandbox@0.12.0
  - @vinhnt-sdk/session@0.12.0
  - @vinhnt-sdk/step-executor@0.12.0
  - @vinhnt-sdk/trace@0.12.0
  - @vinhnt-sdk/workflow@0.12.0

## 0.11.0

### Minor Changes

- a9286a9: Hardening batch P5.10/P5.11 + Phase 6/7 (2026-10-11 → 2026-10-13), aligned by
  the `fixed: ["@vinhnt-sdk/*"]` changesets group.
  
  - **Features**: prompt-cache request shaping (`cache_control` / `prompt_cache_key`); per-step file snapshot → undo (opt-in `fileSnapshot`); permission modes (`default`/`acceptEdits`/`plan`/`bypass`/`auto`) + risk classifier + `PreCompact`/`SessionEnd` hooks; OTel `gen_ai.*` run tracing (opt-in OTLP); session event replay, `SerializedRunState` resume + session fork; `apply_patch` structured `*** Begin Patch` grammar; container sandbox backend (Docker, `--network none`); auto-memory + `MemoryService` search; MCP server dispatch + stdio server; workflow agent graphs; **new package `@vinhnt-sdk/tools-browser`** (browser/image-gen tools, driver-injected); A2A v1.0 Agent Card discovery (`/.well-known/agent-card.json`, ETag/304).
  - **Breaking (barrel/API hygiene, P5.9/P5.11)**: ~78 dead exports removed from package barrels; `@vinhnt-sdk/provider-spec` deleted; `plugin/npm-loader` removed from the SDK (library must not run `npm install`); `define-tool.ts` `any` types replaced with structural interfaces.
  - **Infra**: `scripts/check-docs-exports.mjs` + `scripts/check-dead-exports.mjs --gate` wired into `npm run lint`; AGENTS.md accuracy (22 packages).

### Patch Changes

- Updated dependencies [a9286a9]
  - @vinhnt-sdk/event@0.11.0
  - @vinhnt-sdk/guard@0.11.0
  - @vinhnt-sdk/guardrails@0.11.0
  - @vinhnt-sdk/knowledge@0.11.0
  - @vinhnt-sdk/llm@0.11.0
  - @vinhnt-sdk/permission@0.11.0
  - @vinhnt-sdk/sandbox@0.11.0
  - @vinhnt-sdk/schema@0.11.0
  - @vinhnt-sdk/session@0.11.0
  - @vinhnt-sdk/step-executor@0.11.0
  - @vinhnt-sdk/tools@0.11.0
  - @vinhnt-sdk/trace@0.11.0
  - @vinhnt-sdk/workflow@0.11.0

## 0.1.1-beta.0

### Major Changes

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
  - @vinhnt-sdk/security@0.1.1-beta.0
  - @vinhnt-sdk/knowledge@0.1.1-beta.0
  - @vinhnt-sdk/tools@0.1.1-beta.0
