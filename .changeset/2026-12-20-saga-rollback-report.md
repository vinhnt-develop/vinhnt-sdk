---
"@vinhnt-sdk/tools": patch
---

`ToolSaga` rollback hardening: compensations are retried once with backoff, timeout timers are cleared, and `rollbackStep`/`rollbackAll` return a structured `RollbackReport` (`rolledBack` + `failures`) instead of swallowing compensation errors in a log line.
