---
"@vinhnt-sdk/step-executor": patch
---

Risk-level overrides now fail closed: values other than an explicit `"allow"`/`"deny"` (for example the app-level `"ask"` or a typo) are treated as `approval_required` instead of silently allowing the tool. Previously `permissionRiskDefaults: { destructive: "ask" }` produced `allowed: true`.
