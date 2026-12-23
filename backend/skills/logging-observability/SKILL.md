---
name: logging-observability
description: Add useful logging, request tracing and health checks without leaking secrets or flooding output.
triggers: logging, logs, monitor, observability, trace, debug logging, metrics, health
---
# Logging & observability

1. Use the project's logger; if none, add a tiny wrapper (levels: error, warn, info, debug) controlled by `LOG_LEVEL`.
2. Log **events with context**, not chatter: `{ route, userId, requestId, durationMs, status }`. One line per request at info.
3. Never log passwords, tokens, auth headers, full request bodies, personal data.
4. Errors: log message + stack + context once, at the place that handles them (not at every layer).
5. Add a request id middleware and return it in a header so users can quote it.
6. `/health` (liveness) and optionally `/ready` (DB reachable).
7. Keep debug logs off by default.
