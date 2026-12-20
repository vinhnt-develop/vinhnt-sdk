# @vinhnt-sdk/durable-state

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
