---
name: mongo-schema-design
description: Design Mongoose schemas and queries: embedding vs referencing, indexes, validation, and avoiding slow queries.
triggers: mongo, mongoose, schema, model, database, index, query, populate, aggregate, collection
---
# Mongo / Mongoose design

1. Look at existing models first: naming, timestamps, `toJSON` transforms, ref style.
2. **Embed** when data is read together, small, and owned by the parent (addresses in a user). **Reference** when it is shared, large, unbounded or updated independently (orders → user). Never embed an unbounded array.
3. Add validation in the schema: `required`, `enum`, `min/max`, `trim`, `lowercase`, `match` for email. `unique: true` needs an index — and handle the duplicate-key error (code 11000) as 409.
4. **Indexes** for every field used in `find` filters and `sort`. Compound index order: equality fields first, then sort, then range. Check with `.explain('executionStats')` when slow.
5. Queries: `.lean()` for read-only lists, `.select()` only needed fields, never `find()` without a limit on a big collection, avoid N+1 (`populate` or one `$in` query).
6. Money = integer minor units (cents), not floats. Dates = Date type in UTC.
7. Schema changes on live data: add field optional with default → backfill → then make required (expand/contract). Never rename in one step.
8. Transactions only when truly multi-document and a replica set exists; otherwise design for idempotent steps.

Verify: model loads without error (`node --check`), and show an example document + the index list.
