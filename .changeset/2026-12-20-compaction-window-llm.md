---
"@vinhnt-sdk/knowledge": minor
---

Compaction quality: `TwoStageCompactor` (prune tool output → LLM summary with deadline → rule-based fallback), `selectCompactionWindow()` which pins system messages by role instead of a fixed head count and keeps tool-call/tool-result pairs together, and `LlmCompactorOptions.maxInputChars` to bound the summarizer prompt.
