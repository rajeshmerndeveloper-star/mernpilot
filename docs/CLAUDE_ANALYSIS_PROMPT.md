# Prompt for Claude — MERNPilot repository analysis

**How to use:** Paste everything below the line into Claude (use Claude with GitHub connected, or Claude Code opened at the cloned repo). The repository is public: **https://github.com/rajeshmerndeveloper-star/mernpilot** (branch `main`).

---

You are a senior full-stack engineer and AI-agent architect doing a deep, practical code review of a public GitHub repository.

**Repository:** https://github.com/rajeshmerndeveloper-star/mernpilot (branch: `main`)

## Project context

- **MERNPilot AI** is a local-first AI coding workspace for MERN developers (MongoDB, Express, React, Node.js).
- It runs on the user's own laptop (Windows, 8 GB RAM, Intel i5, no GPU) with a React + Vite frontend and a Node.js + Express backend.
- The **Copilot** is a custom agent loop over free OpenAI-compatible AI providers (NVIDIA NIM, Google Gemini, OpenRouter, Groq, and others). It reads real project files, plans, makes small verified edits via SEARCH/REPLACE blocks, verifies, reviews its own diff, and reports honestly what it checked.
- Around the Copilot: Task Mode, Learn Mode, Team playbook, AI Doctor, code editor (Monaco), terminal (xterm + WebSocket), Git panel (isomorphic-git), MongoDB viewer, security/performance scans, docs & diagram generation, API tester, n8n automations, MCP client, skills (33 built-in `SKILL.md` playbooks), layered file-based memory, semantic search with local MiniLM embeddings, and an agent benchmark (Eval 2.0).
- **Hard constraints for every recommendation:**
  - Free AI providers only. Never suggest a paid-only API or service as a requirement. Paid options are acceptable only when clearly marked optional.
  - Must stay light on an 8 GB RAM laptop with no GPU. Avoid heavy local models, Elasticsearch, external vector databases, Kubernetes, etc.
  - Keep it local-first and single-user. Keys live in `backend/.env` and must never reach the browser or the repository.
  - Keep the existing stack (MERN + Vite/React). Do not suggest a rewrite.
  - `.env` is not in the repo (that is intentional — do not ask for secrets).

## What to read (priority order)

1. `README.md` — the single source of truth for features, setup, env vars, security, tests, limits. The `PHASE*.md` files are older historical notes; do not treat them as current.
2. `backend/services/copilot/` — `loop.js`, `tools.js`, `protocol.js`, `prompt.js`, `plan.js`, `skills.js`, `skillRouter.js`, `onlineSkills.js`, `mcp.js`, `semantic.js`, `repomap.js`, `memorySearch.js`, `memory.js`, `rules.js`, `vision.js`, `subagent.js`, `background.js`, `index.js`.
3. `backend/services/providers.js`, `taskPipeline.js`, `git.js`, `n8n.js`, `brain.js` and the rest of `backend/services/`.
4. `backend/controllers/`, `backend/routes/`, `backend/models/`, `backend/app.js`, `backend/server.js`, `backend/middleware/`.
5. `frontend/src/` — especially `pages/Workspace.jsx`, `components/copilot/`, `components/git/`, `components/editor/`, `components/terminal/`, `components/agentpanel/`, `components/taskmode/`, `components/learn/`, `components/team/`.
6. `backend/tests/`, `backend/evals/` (especially `evals/agent/tasks.js`, `harness.js`, `run.js`), frontend tests, `docker-compose.n8n.yml`, `.mernpilot/`.
7. `docs/` — newcomer overview and presentation (optional; useful for onboarding review).

## What I want from you

Analyse the whole repository as if you were about to join the project as tech lead. Be concrete and evidence-based (cite file paths and line numbers where possible). Prioritise real bugs, security issues, reliability problems and high-leverage improvements over style nits or vague ideas.

Cover these areas:

1. **Executive summary** — what the project is, how mature it is, top 5 strengths, top 5 risks, and an overall rating for a portfolio / student / freelancer project (1–10 with reasoning).
2. **Architecture & code quality** — structure, module boundaries, dependency injection, complexity hotspots, duplication, dead code, leftover files (for example top-level `asyncHandler.js`?), naming, error handling, and anything that will hurt maintenance as it grows.
3. **Copilot agent quality** — prompt design, loop guards, planning/review passes, tool schemas and descriptions, parsing robustness against weak free models, context management/compaction, edit reliability (SEARCH/REPLACE), verification loop, sub-agent/background design, rules/vision/web tools. What would most improve the success rate on free models?
4. **Security & privacy audit** — auth/JWT, rate limiting, CORS, input validation, SSRF in `web_fetch`/`fetch_docs`/MCP, file jail/path traversal, command allow-list and env sanitisation, n8n inbound auth, secret handling, Git token handling, prompt-injection defences, XSS in markdown rendering, WebSocket terminal auth, and any sensitive files accidentally committed. Rate each finding Critical/High/Medium/Low with a concrete fix.
5. **Reliability & performance on 8 GB laptops** — embedding model cold start, memory use, background jobs, SSE streaming, provider fallback/retry/cooldown logic, timeouts, race conditions, Windows-specific issues.
6. **Frontend / UX review** — workspace structure, component sizes, state management, accessibility, loading/error/empty states, responsiveness, Copilot panel UX, and the biggest friction points for a new user.
7. **Testing & benchmark** — gaps in backend/frontend tests, which important paths are untested, eval design, missing task types, and how to make tests faster/more trustworthy.
8. **Docs & onboarding** — could a newcomer clone the repo and run it without help? What is missing or confusing in README, `docs/`, and `.env.example`?
9. **Feature & product gaps** — which missing features would add the most user value at no cost (e.g. PR flow, Playwright UI check, symbol-level edits, per-task routing)? Include rough effort and risk.
10. **Prioritised action plan** — a table of the top 10–15 improvements with: title, category, impact (High/Med/Low), effort (S/M/L), risk, exact files to touch, and a one-paragraph approach. Then a suggested "first week" plan (3 milestones) and a "do not do" list.
11. **Open questions** — anything you need clarified before implementation.

## Rules for your answer

- If a file is too large, say which parts you read.
- Do not invent features, files or line numbers — if you are not sure, say so.
- Separate **facts** (seen in code) from **assumptions**.
- If you can edit the repo (Claude Code), do **not** modify files or open PRs yet — report only.
- If you cannot access the GitHub link, say so clearly and tell me exactly what to paste or upload instead.

Format the answer with clear Markdown headings, short paragraphs, tables where useful, and code snippets only for key fixes.
