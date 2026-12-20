---
"@vinhnt-sdk/durable-state": minor
---

Durable-state hardening: `FileCheckpointer` (atomic JSON persistence for local/desktop deployments), `getWrites`/`clearWrites` with executor replay of pending writes on resume, `fork()` for time-travel branches, and checkpoint lineage fixes (the pre-checkpoint keeps the running node so a crash retries it, post-checkpoints chain `parentConfig`, and resume no longer reuses the source `checkpointId`). `SessionStoreCheckpointer.putWrites` is now implemented instead of a no-op.
