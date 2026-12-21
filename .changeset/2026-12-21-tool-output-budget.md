---
"@vinhnt-sdk/core": patch
"@vinhnt-sdk/knowledge": patch
---

Raise the default tool-output budget from 500 to 4 000 chars in `ContextBudget` (and the matching `ContextCompressor` default). 500 chars (~125 tokens) forced models to re-call tools to see the rest of a result, inflating both steps and cost; 4k keeps a useful result in one shot without dominating the window.
