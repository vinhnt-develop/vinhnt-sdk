---
"@vinhnt-sdk/step-executor": patch
"@vinhnt-sdk/tools": patch
---

Write-ahead saga: a tool invocation is recorded before execution and its compensation is registered the moment the tool declares it, so a tool that crashes after side effects can still be rolled back. A step is only rolled back when self-correction did not recover it, and rollback failures are surfaced through `RollbackReport` instead of being swallowed.
