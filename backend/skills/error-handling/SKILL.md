---
name: error-handling
description: Add reliable error handling to Express/Node/React code: async errors, validation, consistent responses, logging without secrets.
triggers: error handling, try catch, async, exception, 500, unhandled, middleware, validation error, crash
---
# Error handling

1. Find how the project already handles errors (an `asyncHandler`, an error middleware, `utils/response`). Use it. Do not invent a second style.
2. **Every async route** must propagate errors (wrapper or try/catch → `next(err)`). A missing `await` is also an error-handling bug.
3. **Expected errors** (validation, not found, conflict, forbidden) → specific 4xx with a useful message. **Unexpected errors** → log with context, return a generic 500.
4. Central error middleware last in app.js: maps known error types (Mongoose `ValidationError`→400, `CastError`→400, code 11000→409, `JsonWebTokenError`→401).
5. Never leak stack traces, SQL/Mongo messages or file paths to clients in production.
6. Logs: include request id/route/user id, never passwords, tokens, full bodies.
7. Process level: handle `unhandledRejection` by logging and exiting cleanly (let the process manager restart).
8. React: error boundary at the page level, `try/catch` around fetch with a visible error state and retry, never a silent `catch {}`.
9. Verify the failure path, not only the happy path (call it with bad input).
