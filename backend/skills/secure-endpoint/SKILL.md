---
name: secure-endpoint
description: Review or harden an Express/Mongoose endpoint - auth, ownership checks, input validation, NoSQL injection, secrets, rate limits.
triggers: security, secure, auth, authentication, authorization, jwt, protect, injection, validate, sanitize, vulnerability, owasp
---
# Secure an endpoint

Check in this order and report each as OK / FIXED / RISK:
1. **Authentication:** every write route (POST/PUT/PATCH/DELETE) and every route returning private data uses the project's auth middleware. Public by design: login, register, webhooks, health.
2. **Authorization / ownership:** queries are scoped to the logged-in user (`{ _id, owner: req.user._id }`), not just `findById(req.params.id)`. Admin-only actions check the role.
3. **Input validation:** body/query/params validated with the validation library the project already uses; unknown fields dropped; ids checked with `mongoose.isValidObjectId`.
4. **NoSQL injection:** never pass `req.body` / `req.query` objects straight into a query or `$where`; coerce to strings/numbers first.
5. **Mass assignment:** `create`/`update` pick fields explicitly (no `...req.body`, no `role`/`owner`/`isAdmin` from the client).
6. **Secrets:** nothing hard-coded; keys come from `process.env`; `.env` is git-ignored; passwords hashed (bcrypt); JWT secret from env, with an expiry.
7. **Errors:** no stack traces or raw DB errors in responses; correct status codes.
8. **Abuse:** rate limit login and other expensive routes.

Fix with minimal edits in the project's style; do not restructure unrelated code. Never touch `.env`.
