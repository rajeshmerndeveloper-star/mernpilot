---
name: docker-deploy
description: Containerise and deploy a MERN app: Dockerfile, compose, env handling, health checks, free hosting options.
triggers: docker, deploy, dockerfile, compose, hosting, production, container, ci, github actions, render, vercel
---
# Docker & deploy

1. Read package.json scripts and the server entry; note the port and required env vars.
2. **Dockerfile (Node):** `node:20-alpine`, copy `package*.json` first, `npm ci --omit=dev`, then copy source (layer caching), run as non-root `USER node`, `EXPOSE` the port, `CMD ["node","server.js"]`. Add `.dockerignore` (node_modules, .env, .git).
3. **Frontend:** multi-stage build (`npm run build`) → serve static with nginx, or host on Vercel/Netlify.
4. **compose:** `api`, `web`, `mongo` with a named volume; env via `env_file` (never baked into the image); `depends_on` + a `/health` endpoint.
5. **Health endpoint:** `GET /health` → 200 without touching secrets.
6. **CI (GitHub Actions):** install → lint → test → build on every push; secrets in repo settings.
7. Free hosting reality: Render/Railway/Fly free tiers sleep or have limits; MongoDB Atlas M0 is free; say which limits apply and verify current ones with `fetch_docs`.
8. Never put secrets in Dockerfile, compose file or CI yaml in plain text.
