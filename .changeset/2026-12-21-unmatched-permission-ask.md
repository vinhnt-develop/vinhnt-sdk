---
"@vinhnt-sdk/permission": patch
"@vinhnt-sdk/step-executor": patch
---

Permission asks caused by the ABSENCE of a matching rule are now marked `unmatched` and fall through to the risk-based default instead of being treated as explicit rule asks. This makes the `acceptEdits` and `auto` modes effective for tools without explicit rules; previously any configured global ruleset silently disabled those modes. Explicit `ask`/`deny` rules keep their current behavior.
