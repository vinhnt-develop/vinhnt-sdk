---
"@vinhnt-sdk/step-executor": patch
---

`auto` permission mode now runs the risk classifier even when the legacy `autoApprovalEnabled` toggle is on. Previously the blanket auto-approval short-circuited first, so the `auto` classifier was unreachable and `auto` behaved like a full bypass. Legacy auto-approval still applies to non-`auto` modes.
