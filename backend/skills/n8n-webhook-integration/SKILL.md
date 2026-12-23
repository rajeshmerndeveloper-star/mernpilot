---
name: n8n-webhook-integration
description: Add an endpoint to the user's own app that receives or sends n8n webhooks safely (secret check, validation, idempotency).
triggers: n8n, webhook, callback, signature, secret, inbound, outbound, integration, endpoint
---
# Webhook integration with n8n

**Receiving (n8n → this app)**
1. Route `POST /api/hooks/<name>` mounted BEFORE heavy auth, protected by a shared secret header compared with `crypto.timingSafeEqual` (hash both sides first). Missing env secret = reject everything.
2. Validate the body (types, sizes); ignore unknown fields. Respond fast (200/202) and do slow work after responding.
3. **Idempotency:** accept an `eventId`; ignore repeats (n8n retries on timeouts).
4. Rate-limit the route; log event id, never the secret or full payload.

**Sending (this app → n8n)**
1. URL from env (`N8N_BASE_URL` + webhook path), never from user input (SSRF).
2. Timeout (≤ 15s), no redirects, fire-and-forget for notifications (`.catch(() => {})`), awaited for request/response flows.
3. Send the secret header; include a version field in the payload.

Verify with a `curl` example for success, wrong secret (401) and bad body (400).
