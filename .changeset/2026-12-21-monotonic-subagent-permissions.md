---
"@vinhnt-sdk/step-executor": patch
---

Sub-agent runs now enforce a monotonic permission ceiling: before a tool executes, the parent run's effective permission is checked and a child can never run a tool the parent would be denied, regardless of the child's own ruleset. Covered by a step-executor test with a parent/child run pair.
