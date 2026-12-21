# @vinhnt-sdk/durable-state

## 0.29.2

### Patch Changes

- @vinhnt-sdk/schema@0.29.2
  - @vinhnt-sdk/session@0.29.2

## 0.29.1

### Patch Changes

- @vinhnt-sdk/schema@0.29.1
  - @vinhnt-sdk/session@0.29.1

## 0.29.0

### Patch Changes

- @vinhnt-sdk/schema@0.29.0
  - @vinhnt-sdk/session@0.29.0

## 0.28.1

### Patch Changes

- @vinhnt-sdk/schema@0.28.1
  - @vinhnt-sdk/session@0.28.1

## 0.28.0

### Patch Changes

- @vinhnt-sdk/session@0.28.0
  - @vinhnt-sdk/schema@0.28.0

## 0.27.0

### Minor Changes

- aa72b6c: Durable-state hardening: `BaseCheckpointer` (implement 3 storage primitives, inherit checkpoint semantics) so applications can validate their own SQLite/Postgres/Redis adapters instead of the SDK shipping database-specific ones; `FileCheckpointer` as the reference durable adapter (atomic JSON); `getWrites`/`clearWrites` with executor replay of pending writes on resume; `fork()` for time-travel branches; `put()` assigns a `checkpointId` when missing; and checkpoint lineage fixes (the pre-checkpoint keeps the running node so a crash retries it, post-checkpoints chain `parentConfig`, and resume no longer reuses the source `checkpointId`). `SessionStoreCheckpointer.putWrites` is now implemented instead of a no-op.

### Patch Changes

- @vinhnt-sdk/schema@0.27.0
  - @vinhnt-sdk/session@0.27.0

## 0.26.9

### Patch Changes

- @vinhnt-sdk/schema@0.26.9
  - @vinhnt-sdk/session@0.26.9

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
- @vinhnt-sdk/schema@0.26.8
  - @vinhnt-sdk/session@0.26.8

## 0.26.7

### Patch Changes

- @vinhnt-sdk/schema@0.26.7
  - @vinhnt-sdk/session@0.26.7

## 0.26.6

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.6
  - @vinhnt-sdk/session@0.26.6

## 0.26.5

### Patch Changes

- Improve model-attempt tracing and OpenAI-compatible wire diagnostics, reject incomplete or malformed model turns, preserve redacted response correlation for guardrail outcomes, and let file-write precondition failures enter self-correction instead of being misclassified as permission denials. Also tighten optional-field handling in durable state results.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.5
  - @vinhnt-sdk/session@0.26.5

## 0.26.4

### Patch Changes

- @vinhnt-sdk/schema@0.26.4
  - @vinhnt-sdk/session@0.26.4

## 0.26.3

### Patch Changes

- @vinhnt-sdk/schema@0.26.3
  - @vinhnt-sdk/session@0.26.3

## 0.26.2

### Patch Changes

- @vinhnt-sdk/schema@0.26.2
  - @vinhnt-sdk/session@0.26.2

## 0.26.1

### Patch Changes

- @vinhnt-sdk/schema@0.26.1
  - @vinhnt-sdk/session@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.0
  - @vinhnt-sdk/session@0.26.0

## 0.25.3

### Patch Changes

- @vinhnt-sdk/schema@0.25.3
  - @vinhnt-sdk/session@0.25.3

## 0.25.2

### Patch Changes

- @vinhnt-sdk/schema@0.25.2
  - @vinhnt-sdk/session@0.25.2

## 0.25.1

### Patch Changes

- @vinhnt-sdk/schema@0.25.1
  - @vinhnt-sdk/session@0.25.1

## 0.25.0

### Patch Changes

- @vinhnt-sdk/schema@0.25.0
  - @vinhnt-sdk/session@0.25.0

## 0.24.0

### Patch Changes

- @vinhnt-sdk/schema@0.24.0
  - @vinhnt-sdk/session@0.24.0

## 0.23.1

### Patch Changes

- @vinhnt-sdk/schema@0.23.1
  - @vinhnt-sdk/session@0.23.1

## 0.23.0

### Minor Changes

- Add `@vinhnt-sdk/durable-state` — durable state management for agent orchestration.
  
  New package (beta). Provides StateChannel + Reducer, StateGraph builder, Checkpointer with StateSnapshot, interrupt()/Command(resume) durable HITL primitive, StateGraphExecutor runtime, AttachmentRef + BinaryAttachmentStore (binary refs outside JSON checkpoints), and session adapter (SerializedRunState <-> StateSnapshot) for integrating with @vinhnt-sdk/session.
  
  Not merged into @vinhnt-sdk/workflow — kept separate to avoid forcing the heavy graph/checkpoint dependency on all consumers. Neutral naming (no LangGraph brand coupling).
  
  Install: `npm install @vinhnt-sdk/durable-state` or `pnpm add @vinhnt-sdk/durable-state`

### Patch Changes

- @vinhnt-sdk/schema@0.23.0
  - @vinhnt-sdk/session@0.23.0
