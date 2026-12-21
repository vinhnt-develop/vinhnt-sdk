---
"@vinhnt-sdk/core": patch
---

Parallel sub-agent results now name the agent on every line (`[OK] <agentId>: …` / `[ERROR] <agentId> failed: …`) and failures are logged with `getLogger().warn`. Previously a failed child returned a bare `[ERROR] …` string that a model could summarize away as success.
