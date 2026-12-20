---
"@vinhnt-sdk/core": patch
---

Compaction trigger now honors `ContextBudget.maxContextTokens` (the documented compaction budget) instead of only the provider context window, so lowering the budget actually enables compaction. Added a unit test for both the budget and provider-window paths.
