# @vinhnt-sdk/session

## 0.29.2

### Patch Changes

- @vinhnt-sdk/guard@0.29.2
  - @vinhnt-sdk/schema@0.29.2

## 0.29.1

### Patch Changes

- @vinhnt-sdk/guard@0.29.1
  - @vinhnt-sdk/schema@0.29.1

## 0.29.0

### Patch Changes

- @vinhnt-sdk/guard@0.29.0
  - @vinhnt-sdk/schema@0.29.0

## 0.28.1

### Patch Changes

- @vinhnt-sdk/guard@0.28.1
  - @vinhnt-sdk/schema@0.28.1

## 0.28.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/guard@0.28.0
  - @vinhnt-sdk/schema@0.28.0

## 0.27.0

### Patch Changes

- @vinhnt-sdk/guard@0.27.0
  - @vinhnt-sdk/schema@0.27.0

## 0.26.9

### Patch Changes

- @vinhnt-sdk/guard@0.26.9
  - @vinhnt-sdk/schema@0.26.9

## 0.26.8

### Patch Changes

- @vinhnt-sdk/guard@0.26.8
  - @vinhnt-sdk/schema@0.26.8

## 0.26.7

### Patch Changes

- @vinhnt-sdk/guard@0.26.7
  - @vinhnt-sdk/schema@0.26.7

## 0.26.6

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.6
  - @vinhnt-sdk/guard@0.26.6

## 0.26.5

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.5
  - @vinhnt-sdk/guard@0.26.5

## 0.26.4

### Patch Changes

- @vinhnt-sdk/guard@0.26.4
  - @vinhnt-sdk/schema@0.26.4

## 0.26.3

### Patch Changes

- @vinhnt-sdk/guard@0.26.3
  - @vinhnt-sdk/schema@0.26.3

## 0.26.2

### Patch Changes

- @vinhnt-sdk/guard@0.26.2
  - @vinhnt-sdk/schema@0.26.2

## 0.26.1

### Patch Changes

- @vinhnt-sdk/guard@0.26.1
  - @vinhnt-sdk/schema@0.26.1

## 0.26.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.0
  - @vinhnt-sdk/guard@0.26.0

## 0.25.3

### Patch Changes

- @vinhnt-sdk/guard@0.25.3
  - @vinhnt-sdk/schema@0.25.3

## 0.25.2

### Patch Changes

- @vinhnt-sdk/guard@0.25.2
  - @vinhnt-sdk/schema@0.25.2

## 0.25.1

### Patch Changes

- @vinhnt-sdk/guard@0.25.1
  - @vinhnt-sdk/schema@0.25.1

## 0.25.0

### Patch Changes

- @vinhnt-sdk/guard@0.25.0
  - @vinhnt-sdk/schema@0.25.0

## 0.24.0

### Patch Changes

- @vinhnt-sdk/guard@0.24.0
  - @vinhnt-sdk/schema@0.24.0

## 0.23.1

### Patch Changes

- @vinhnt-sdk/guard@0.23.1
  - @vinhnt-sdk/schema@0.23.1

## 0.23.0

### Patch Changes

- @vinhnt-sdk/guard@0.23.0
  - @vinhnt-sdk/schema@0.23.0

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
  - @vinhnt-sdk/guard@0.22.0

## 0.21.0

### Minor Changes

- add6cda: Answer steering inputs admitted during a run's final step before the run settles, and stop replaying pending inputs twice.
  
  - `RunStateMachine.hasPendingInputs()` exposes the buffered input queue.
  - The run loop continues for one more step when a step completes with pending inputs (bounded by `maxSteps`), so the steer is answered by the run that admitted it.
  - `AgentKernel.sendInput()` returns `false` once the run is no longer live, letting callers fall back instead of reporting a false acceptance.
  - `loadSessionHistory()` excludes admitted-but-un-promoted inputs; the kernel's pending-input hydration is their single delivery path.

### Patch Changes

- @vinhnt-sdk/guard@0.21.0
  - @vinhnt-sdk/schema@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [0ca6a58]
  - @vinhnt-sdk/schema@0.20.0
  - @vinhnt-sdk/guard@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [b476bec]
  - @vinhnt-sdk/schema@0.19.0
  - @vinhnt-sdk/guard@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d9a75b9]
  - @vinhnt-sdk/schema@0.18.0
  - @vinhnt-sdk/guard@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [ffbffa5]
  - @vinhnt-sdk/schema@0.17.0
  - @vinhnt-sdk/guard@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [8401a47]
  - @vinhnt-sdk/schema@0.16.0
  - @vinhnt-sdk/guard@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.15.0
  - @vinhnt-sdk/guard@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [83d6536]
  - @vinhnt-sdk/schema@0.14.0
  - @vinhnt-sdk/guard@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [5b3ecb6]
  - @vinhnt-sdk/schema@0.13.0
  - @vinhnt-sdk/guard@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.12.0
  - @vinhnt-sdk/guard@0.12.0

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
  - @vinhnt-sdk/schema@0.11.0
