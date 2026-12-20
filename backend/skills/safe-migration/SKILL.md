---
name: safe-migration
description: Change data models, APIs or schemas on a live system without breaking existing data or clients (expand → migrate → contract).
triggers: migration, rename, schema change, breaking change, backfill, deprecate, version, legacy data
---
# Safe migration (expand / migrate / contract)

1. **Expand:** add the new field/endpoint/column alongside the old. Old code keeps working.
2. **Dual-write / read-fallback:** new code writes both (or reads new, falls back to old).
3. **Backfill:** idempotent script, batched, resumable, with a dry-run flag and a count of rows changed. Never run it implicitly at server start.
4. **Switch reads** to the new shape; watch for errors.
5. **Contract:** remove the old field/endpoint only after nothing uses it (`search_code` all callers, check client code).
6. Rollback plan in one line. Backups before destructive steps.
7. API versioning for public clients: keep the old response shape until clients move.
Report the exact order the user must run things in.
