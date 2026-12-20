---
"@vinhnt-sdk/durable-state": minor
---

Durable-state hardening: `BaseCheckpointer` (implement 3 storage primitives, inherit checkpoint semantics) plus a public `@vinhnt-sdk/durable-state/testing` conformance suite so applications can validate their own SQLite/Postgres/Redis adapters instead of the SDK shipping database-specific ones; `FileCheckpointer` as the reference durable adapter (atomic JSON); `getWrites`/`clearWrites` with executor replay of pending writes on resume; `fork()` for time-travel branches; `put()` assigns a `checkpointId` when missing; and checkpoint lineage fixes (the pre-checkpoint keeps the running node so a crash retries it, post-checkpoints chain `parentConfig`, and resume no longer reuses the source `checkpointId`). `SessionStoreCheckpointer.putWrites` is now implemented instead of a no-op.
