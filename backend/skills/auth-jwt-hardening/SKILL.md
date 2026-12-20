---
name: auth-jwt-hardening
description: Review or build authentication/authorisation (JWT, passwords, sessions, roles) safely.
triggers: auth, jwt, login, password, token, session, permission, role, authorize, security, cookie
---
# Authentication & authorisation

1. Read the existing auth middleware and login/register controllers before changing anything.
2. **Passwords:** bcrypt/argon2 with cost ≥ 10; never log or return the hash; `select: false` on the field; generic "invalid credentials" message (no user enumeration); rate-limit login.
3. **JWT:** secret from env (≥32 random chars) and the server refuses to start without it; short expiry (15-60 min) + refresh if needed; verify with an explicit algorithm; never put sensitive data in the payload.
4. **Transport:** prefer httpOnly + Secure + SameSite cookies over localStorage when possible; CORS limited to the real frontend origin, not `*` with credentials.
5. **Authorise every route:** `protect` middleware on all non-public routes; check ownership/role on the resource (not just "logged in").
6. **Input:** validate/normalise email (lowercase), limit body size, reject NoSQL operator objects (`{ "$gt": "" }`) in login/query inputs.
7. Reset/verify flows: random single-use tokens, stored hashed, short expiry.
8. Verify: one test or curl for success, wrong password, missing token, someone else's resource.
Never commit `.env`; never echo a real secret back to the user.
