---
"@vinhnt-sdk/tools": patch
"@vinhnt-sdk/step-executor": patch
"@vinhnt-sdk/sandbox": patch
"@vinhnt-sdk/lsp": patch
"@vinhnt-sdk/durable-state": patch
"@vinhnt-sdk/core": patch
"@vinhnt-sdk/knowledge": patch
---

Security and correctness fixes from the 2026-12-20 review:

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
