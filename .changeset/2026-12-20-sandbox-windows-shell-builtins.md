---
"@vinhnt-sdk/sandbox": patch
---

Fix Windows command execution: `echo`, `dir` and other cmd builtins were passed to `execFile` as if they were executables, failing with an empty exit 1. Simple builtin commands now run through `cmd.exe /c` (compound commands keep the original target so the shell cannot smuggle a second command), and spawn failures surface their message in `stderr` instead of being swallowed.
