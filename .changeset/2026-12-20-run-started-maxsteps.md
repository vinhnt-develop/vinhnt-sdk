---
"@vinhnt-sdk/core": patch
---

`run.started` now includes the effective `maxSteps`. The event schema already had the field, but the emitter omitted it, so step-limit failures were not debuggable from the run log.
