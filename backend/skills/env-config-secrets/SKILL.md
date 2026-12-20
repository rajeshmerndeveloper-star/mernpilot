---
name: env-config-secrets
description: Handle configuration, environment variables and secrets safely (.env, example files, startup validation, gitignore).
triggers: env, dotenv, config, secret, api key, configuration, environment, gitignore, credentials
---
# Config & secrets

1. Secrets live ONLY in `.env` (git-ignored). Commit `.env.example` with placeholders and comments. Check `.gitignore` has `.env` and `!.env.example`.
2. Never read, print or paste a real key. If the user pasted one in chat or code, tell them to rotate it.
3. Load config once in `config/` (dotenv) and import from there — no `process.env.X` scattered everywhere.
4. **Validate at startup:** required vars present, `PORT` numeric, secrets minimum length; exit with a clear message naming the variable (not its value).
5. Different values per environment (dev/test/prod); safe defaults only for non-secrets.
6. Frontend: only `VITE_`-prefixed vars are public — never put a secret there.
7. If a secret may have reached git history, rotate it (removing the file is not enough).
Verify: app starts with a valid `.env`, fails clearly with a missing one.
