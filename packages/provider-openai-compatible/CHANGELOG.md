# @vinhnt-sdk/provider-openai-compatible

## 0.29.2

### Patch Changes

- @vinhnt-sdk/config@0.29.2
  - @vinhnt-sdk/guard@0.29.2
  - @vinhnt-sdk/schema@0.29.2

## 0.29.1

### Patch Changes

- @vinhnt-sdk/config@0.29.1
  - @vinhnt-sdk/guard@0.29.1
  - @vinhnt-sdk/schema@0.29.1

## 0.29.0

### Patch Changes

- @vinhnt-sdk/config@0.29.0
  - @vinhnt-sdk/guard@0.29.0
  - @vinhnt-sdk/schema@0.29.0

## 0.28.1

### Patch Changes

- @vinhnt-sdk/config@0.28.1
  - @vinhnt-sdk/guard@0.28.1
  - @vinhnt-sdk/schema@0.28.1

## 0.28.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/guard@0.28.0
  - @vinhnt-sdk/config@0.28.0
  - @vinhnt-sdk/schema@0.28.0

## 0.27.0

### Patch Changes

- @vinhnt-sdk/config@0.27.0
  - @vinhnt-sdk/guard@0.27.0
  - @vinhnt-sdk/schema@0.27.0

## 0.26.9

### Patch Changes

- @vinhnt-sdk/config@0.26.9
  - @vinhnt-sdk/guard@0.26.9
  - @vinhnt-sdk/schema@0.26.9

## 0.26.8

### Patch Changes

- @vinhnt-sdk/config@0.26.8
  - @vinhnt-sdk/guard@0.26.8
  - @vinhnt-sdk/schema@0.26.8

## 0.26.7

### Patch Changes

- @vinhnt-sdk/config@0.26.7
  - @vinhnt-sdk/guard@0.26.7
  - @vinhnt-sdk/schema@0.26.7

## 0.26.6

### Patch Changes

- Prevent false-success when an agent promises a file action without a successful tool result, correlate each model attempt with its terminal outcome, and make full request snapshots configurable while preserving existing SDK defaults.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.6
  - @vinhnt-sdk/config@0.26.6
  - @vinhnt-sdk/guard@0.26.6

## 0.26.5

### Patch Changes

- Improve model-attempt tracing and OpenAI-compatible wire diagnostics, reject incomplete or malformed model turns, preserve redacted response correlation for guardrail outcomes, and let file-write precondition failures enter self-correction instead of being misclassified as permission denials. Also tighten optional-field handling in durable state results.
- Updated dependencies
  - @vinhnt-sdk/schema@0.26.5
  - @vinhnt-sdk/config@0.26.5
  - @vinhnt-sdk/guard@0.26.5

## 0.26.4

### Patch Changes

- @vinhnt-sdk/config@0.26.4
  - @vinhnt-sdk/guard@0.26.4
  - @vinhnt-sdk/schema@0.26.4

## 0.26.3

### Patch Changes

- @vinhnt-sdk/config@0.26.3
  - @vinhnt-sdk/guard@0.26.3
  - @vinhnt-sdk/schema@0.26.3

## 0.26.2

### Patch Changes

- @vinhnt-sdk/config@0.26.2
  - @vinhnt-sdk/guard@0.26.2
  - @vinhnt-sdk/schema@0.26.2

## 0.26.1

### Patch Changes

- @vinhnt-sdk/config@0.26.1
  - @vinhnt-sdk/guard@0.26.1
  - @vinhnt-sdk/schema@0.26.1

## 0.26.0

### Minor Changes

- The `onWireRequest` callback now receives optional SDK `callMetadata` (`attemptId` and `phase`) as a third argument. The metadata remains diagnostic-only and is not serialized in the upstream request body.

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.26.0
  - @vinhnt-sdk/config@0.26.0
  - @vinhnt-sdk/guard@0.26.0

## 0.25.3

### Patch Changes

- @vinhnt-sdk/config@0.25.3
  - @vinhnt-sdk/guard@0.25.3
  - @vinhnt-sdk/schema@0.25.3

## 0.25.2

### Patch Changes

- Add `rawBody` (deep-redacted) to `UpstreamError` so the agent can log/diagnose the exact upstream provider error body (e.g. which field caused HTTP 400) instead of only the generic "Upstream request failed with HTTP 400".
- @vinhnt-sdk/config@0.25.2
  - @vinhnt-sdk/guard@0.25.2
  - @vinhnt-sdk/schema@0.25.2

## 0.25.1

### Patch Changes

- Fix Google provider authentication and parameter stripping
  
  - Use `?key=<API_KEY>` query parameter instead of `Authorization: Bearer <key>` header for Google's Generative Language API (fixes 401 OAuth error)
  - Add `stripParameters` option to drop OpenAI-specific fields Google doesn't recognise (fixes 400 Bad Request: `parallel_tool_calls`, `stream_options`, `presence_penalty`, etc.)
  - Add `nativeChatUrl` override for providers with non-standard chat endpoints
  - Add `authStyle` support (bearer | query | header-x-goog | header-x-api-key)
- @vinhnt-sdk/config@0.25.1
  - @vinhnt-sdk/guard@0.25.1
  - @vinhnt-sdk/schema@0.25.1

## 0.25.0

### Minor Changes

- feat: add flexible auth and custom chat URL per provider
  
  Add `authStyle` ('bearer' | 'query' | 'header-x-goog' | 'header-x-api-key') and `nativeChatUrl` options to `OpenAICompatibleProviderOptions` so consumers can configure non-OpenAI-compatible providers (e.g. Google native `x-goog-api-key`, Anthropic `x-api-key`) without forking the SDK.
- Add `authStyle` and `nativeChatUrl` options to `OpenAICompatibleProvider` and `ProviderPreset` so consumers can configure non-OpenAI providers (e.g. Google native `x-goog-api-key`, Anthropic `x-api-key`, query-param API keys) without forking the SDK. `authStyle` defaults to `'bearer'`; `nativeChatUrl` defaults to `${baseUrl}/chat/completions`.

### Patch Changes

- @vinhnt-sdk/config@0.25.0
  - @vinhnt-sdk/guard@0.25.0
  - @vinhnt-sdk/schema@0.25.0

## 0.24.0

### Minor Changes

- refactor: remove provider-specific presets from provider-openai-compatible
  
  Remove DeepSeek, Anthropic, and Ollama presets from `@vinhnt-sdk/provider-openai-compatible`. The package now exports only the generic `createProviderFromPreset` factory and `OpenAICompatibleProvider`. Provider-specific presets belong in the application layer so consumers can extend without forking. Use `createProviderFromPreset` to configure Google (or any OpenAI-compatible) provider directly.

### Patch Changes

- @vinhnt-sdk/config@0.24.0
  - @vinhnt-sdk/guard@0.24.0
  - @vinhnt-sdk/schema@0.24.0

## 0.23.1

### Patch Changes

- @vinhnt-sdk/config@0.23.1
  - @vinhnt-sdk/guard@0.23.1
  - @vinhnt-sdk/schema@0.23.1

## 0.23.0

### Patch Changes

- @vinhnt-sdk/config@0.23.0
  - @vinhnt-sdk/guard@0.23.0
  - @vinhnt-sdk/schema@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.22.0
  - @vinhnt-sdk/config@0.22.0
  - @vinhnt-sdk/guard@0.22.0

## 0.21.0

### Patch Changes

- @vinhnt-sdk/config@0.21.0
  - @vinhnt-sdk/guard@0.21.0
  - @vinhnt-sdk/schema@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [0ca6a58]
  - @vinhnt-sdk/schema@0.20.0
  - @vinhnt-sdk/config@0.20.0
  - @vinhnt-sdk/guard@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [b476bec]
  - @vinhnt-sdk/schema@0.19.0
  - @vinhnt-sdk/config@0.19.0
  - @vinhnt-sdk/guard@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d9a75b9]
  - @vinhnt-sdk/schema@0.18.0
  - @vinhnt-sdk/config@0.18.0
  - @vinhnt-sdk/guard@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [ffbffa5]
  - @vinhnt-sdk/schema@0.17.0
  - @vinhnt-sdk/config@0.17.0
  - @vinhnt-sdk/guard@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [8401a47]
  - @vinhnt-sdk/schema@0.16.0
  - @vinhnt-sdk/config@0.16.0
  - @vinhnt-sdk/guard@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.15.0
  - @vinhnt-sdk/config@0.15.0
  - @vinhnt-sdk/guard@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [83d6536]
  - @vinhnt-sdk/schema@0.14.0
  - @vinhnt-sdk/config@0.14.0
  - @vinhnt-sdk/guard@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [5b3ecb6]
  - @vinhnt-sdk/schema@0.13.0
  - @vinhnt-sdk/config@0.13.0
  - @vinhnt-sdk/guard@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies
  - @vinhnt-sdk/schema@0.12.0
  - @vinhnt-sdk/config@0.12.0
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
  - @vinhnt-sdk/config@0.11.0
  - @vinhnt-sdk/guard@0.11.0
  - @vinhnt-sdk/schema@0.11.0
