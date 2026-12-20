---
name: api-design
description: Design or extend REST endpoints in Express: resources, status codes, validation, pagination, errors, auth.
triggers: api, endpoint, route, rest, controller, express, request, response, status code, pagination
---
# API design (Express)

1. Read 2 existing routes + controllers first and copy their structure, response helper and error style.
2. **Resource naming:** plural nouns (`/orders`), verbs only for real actions (`POST /orders/:id/cancel`). Nested only one level.
3. **Status codes:** 201 create, 200 read/update, 204 delete, 400 invalid input, 401 not signed in, 403 not allowed, 404 not found, 409 conflict, 422 only if the project already uses it. Never 200 with `{error}`.
4. **Validate input at the edge** with the project's validator (zod/joi/express-validator; if none, small explicit checks). Reject unknown/oversized fields. Parse ids (`mongoose.isValidObjectId`).
5. **Authorise the resource**, not just the user: `Order.findOne({ _id, owner: req.user._id })`.
6. **Lists:** `page`/`limit` with a max limit (e.g. 100), stable sort, return `{ data, page, limit, total }` or the project's shape. Add an index for the sort/filter field.
7. **Errors:** one consistent shape; no stack traces or DB messages to clients.
8. Idempotency for retried POSTs where it matters (unique key / upsert).
9. Register the router in app.js, document the route in the README/API docs if the project has them.
10. Verify with a test or an exact `curl` example for success + one failure case.
