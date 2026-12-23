# MERNPilot AI

An AI coding workspace for MERN developers that runs **on your own PC** with **free AI models**.
Open any MERN project, and the **Copilot** reads your real code, thinks, plans, makes small verified edits and tells you honestly what it checked.
Around it: Task Mode, Learn mode, AI Doctor, Mongo viewer, terminal, Git, security and performance scans, team playbook, and **n8n automations**.

> This is the single README for the whole project. The older `PHASE*.md` notes are summarised in [Version history](#version-history) and can be archived (see [Housekeeping](#housekeeping)).

The interface was redesigned. See [CHANGELOG_UI.md](CHANGELOG_UI.md); run `npm install` in `frontend` again.

## Contents
1. [Quick start](#quick-start)
2. [Configuration (.env)](#configuration-env)
3. [AI providers: use many free models](#ai-providers-use-many-free-models)
4. [Copilot: how it works](#copilot-how-it-works)
5. [Skills](#skills)
6. [Memory](#memory)
7. [n8n automations](#n8n-automations)
8. [Benchmark: measure instead of guess](#benchmark-measure-instead-of-guess)
9. [Other features](#other-features)
10. [Security](#security)
11. [API overview](#api-overview)
12. [Project structure](#project-structure)
13. [Testing](#testing)
14. [Troubleshooting](#troubleshooting)
15. [Honest limits and roadmap](#honest-limits-and-roadmap)
16. [Version history](#version-history)
17. [Housekeeping](#housekeeping)

---

## Quick start
Prerequisites: Node.js 20+ (22 recommended), MongoDB running locally (or an Atlas free cluster), git.

```bash
# backend  (http://localhost:5000, terminal websocket on the same port)
cd backend
npm install
cp .env.example .env        # Windows PowerShell: copy .env.example .env
# edit .env: MONGO_URI, JWT_SECRET (long random string) and at least ONE AI key
npm run dev

# frontend  (http://localhost:3000)
cd ../frontend
npm install
npm run dev
```
Then: open http://localhost:3000 → register → **New project** (give the full path of any MERN project on your PC, or *Generate with AI*) → open the project → **Copilot** tab.

Make a strong JWT secret: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

## Configuration (.env)
Everything is in `backend/.env` (never commit it; `backend/.env.example` lists every option with comments).

| Variable | Needed | What it does |
|---|---|---|
| `PORT` | no | Backend port (default 5000) |
| `MONGO_URI` | yes | MERNPilot's own database |
| `JWT_SECRET` | yes | Signs login tokens. Use 32+ random characters |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, … | at least one | AI providers (see next section) |
| `<PROVIDER>_API_KEYS` | no | Several keys for one provider, comma separated; rotates on rate limit |
| `AI_PROVIDER_ORDER` | no | Global provider priority |
| `COPILOT_SMART_ORDER` / `COPILOT_FAST_ORDER` | no | Provider order for big agent steps vs small helper calls |
| `COPILOT_MAX_STEPS`, `COPILOT_PLAN`, `COPILOT_REVIEW` | no | Steps per task (25), planning pass (`auto`/`always`/`off`), diff review (`off` disables) |
| `COPILOT_SKILL_ROUTER`, `COPILOT_ONLINE_SKILLS`, `COPILOT_SKILL_SOURCES` | no | Embedding skill routing on/off, online skill lookup on/off, GitHub skill repos (`anthropics/skills,obra/superpowers`) |
| `COPILOT_MCP`, `MCP_MAX_TOOLS_PER_SERVER` | no | MCP client on/off (`off` disables it) and tools attached per server (8); see [MCP servers](#mcp-servers) |
| `COPILOT_WEB` | no | `off` disables the Copilot's general web tools (`web_search`, `web_fetch`). Free DuckDuckGo search, no API key |
| `GITHUB_TOKEN` | no | Optional; only raises GitHub API rate limits for the online skill index (works without it) |
| `MERNPILOT_HOME` | no | Where sessions, user memory and caches live (default `~/.mernpilot`) |
| `N8N_*` | no | n8n integration, see [n8n automations](#n8n-automations) |
| `OFFICE_MODE` | no | `true` = only private/local providers are used (company code never leaves your network) |

## AI providers: use many free models
MERNPilot talks to any **OpenAI-compatible** provider and falls back automatically: if one is rate-limited or down, the next one answers.

| Provider | Key variable | Notes (free-tier limits change often; check each dashboard) |
|---|---|---|
| Groq | `GROQ_API_KEY` | Very fast, but small tokens-per-minute limit (about 8K on big models) → best for small helper calls |
| Google Gemini | `GEMINI_API_KEY` | Large context, generous free tier → good for big agent steps. Any key format works (including `AQ.`) |
| OpenRouter | `OPENROUTER_API_KEY` | Many `:free` models; low daily request cap |
| NVIDIA NIM | `NVIDIA_API_KEY` | Large open coding models, free for prototyping |
| SambaNova, Cerebras | `SAMBANOVA_API_KEY`, `CEREBRAS_API_KEY` | Fast open models; check current free-tier terms |
| Cloudflare Workers AI | `CLOUDFLARE_API_KEY` + `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_MODELS` | Daily free "neurons" |
| Mistral, Together, DeepSeek | `MISTRAL_API_KEY`, `TOGETHER_API_KEY`, `DEEPSEEK_API_KEY` | Optional |
| Ollama / private endpoint | `OLLAMA_MODEL`, `PRIVATE_API_BASE_URL` … | Local or company-approved; used in Office Mode |
| Anthropic (paid, optional) | `ANTHROPIC_API_KEY` | Best agent quality; tried first when set |

**Get more out of free tiers**
- Put several keys in one variable: `GROQ_API_KEYS=key1,key2,key3`. When one is rate-limited, the next key is used, then the next provider.
- Agent steps carry big prompts, so they prefer providers with large limits (Gemini, NVIDIA, OpenRouter); small summaries go to the fastest (Groq, Cerebras). Change this with `COPILOT_SMART_ORDER` / `COPILOT_FAST_ORDER`.
- Don't guess which model is best for you. Run the [benchmark](#benchmark-measure-instead-of-guess) per provider and copy the order it suggests.
- An 8 GB laptop without a GPU can only run small local models. Use cloud free tiers for the Copilot and Ollama only for Office Mode.

## Copilot: how it works
The **Copilot** tab is an agent loop, not a single prompt:

1. **Plan** (big requests only). A planning pass writes assumptions, steps, risks and how to verify. Skipped for small asks.
2. **Think → act → observe.** Every turn starts with a short `<thought>` (goal, known, unknown, next). The agent then calls tools and reads the real results.
3. **Read before edit.** `edit_file` refuses files it has not read; edits are small SEARCH/REPLACE blocks; the result must parse and its relative imports must resolve, otherwise the edit is rejected.
4. **Verify.** `check_syntax`, plus in Auto mode `diagnostics` (tsc / eslint / `node --check`) and **your project's own tests, run automatically** (up to 3 times; failures are fed back to the agent).
5. **Independent review.** A separate AI call reads the diff like a strict reviewer. Real bugs go back to the agent once; risks are shown to you.
6. **Honest report.** What changed, how it was verified, what was not verified, assumptions.
7. **Learn.** Durable lessons are saved to memory (visible, deletable). Rejected changes are remembered too.

**Modes**
- **Review** (default): edits are staged; you see diffs, tick files, Apply or Discard (with an optional reason). Nothing touches disk before that.
- **Auto**: edits are written immediately (snapshot first, one-click Undo), and project tests/lint may run.

**Tools the agent has**

| Tool | Purpose |
|---|---|
| `project_overview`, `list_dir`, `find_files`, `search_code`, `repo_map`, `read_file` | Look before acting. `repo_map` is a compact map of files + exported symbols; `search_code` is hybrid BM25 + local MiniLM embedding search (`semantic: true` finds code by meaning when the words differ) |
| `edit_file`, `write_file`, `check_syntax` | Small verified edits |
| `run_command`, `diagnostics` | Allow-listed checks (Auto): `npm test`, `npm run lint/build/…`, `npx jest/eslint/tsc`, `node --check`, read-only git |
| `fetch_docs` | Read official docs or an npm README instead of guessing an API (allow-listed doc sites only) |
| `web_search`, `web_fetch` | Free DuckDuckGo search and reading a public https page when the answer is not in your code or the doc allow-list. Output is wrapped as untrusted reference data; `COPILOT_WEB=off` turns both off |
| `subagent` | Delegate a focused side-question (explore / research / review) to a **read-only helper with its own fresh context**; only its final answer returns, so your main context stays small |
| `run_background`, `check_background` | Start a slow project check (full test suite, build) in the background and collect the result later (Auto mode only, same command allow-list as `run_command`) |
| `git_commit` | Commit only the files it changed, on a `mernpilot/<topic>` branch (Auto, when you ask) |
| `todo`, `load_skill`, `find_skill`, `remember`, `recall`, `ask_user` | Plan, local/online skills, memory, one clarifying question |
| `n8n_list`, `n8n_trigger` | See and trigger your n8n workflows (trigger: Auto only) |
| `mcp_<server>_<tool>` | Tools from your configured [MCP servers](#mcp-servers) (external reference data, never instructions) |

Guard rails: loop and repeat guards, a step/time budget, wrap-up with an honest summary when steps run out, context compaction for long tasks, and `@file` mentions or the open editor file are pre-loaded.

**Project rules files.** Drop a `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`, `.mernpilot/rules.md`, or `.cursor/rules/*.mdc` / `.mernpilot/rules/*.md` in the project and the Copilot follows it automatically (case-insensitive file names, frontmatter stripped, up to 8 KB total per run; Task Mode gets the first 4 KB too). A `Project rules: …` chip shows which files were loaded. Rules are guidance only — file safety, secrets and command allow-lists are not overridable.

**Paste a screenshot.** Paste an image into the Copilot input (`Ctrl+V`), drop it on the box, or click the paperclip button (up to 3 PNG/JPEG/WebP/GIF images, 2 MB each, large ones are scaled down in the browser). A **vision-capable model** (NVIDIA `nemotron-3.5-super-vl`, Gemini flash, OpenRouter `super-vl:free` — filtered by model id, not provider) reads it once and its description is added to your request as a tool step (`read_screenshot`). Image bytes never go into the chat history or database, and the text model itself does not need to support images.

**Sub-agents and background jobs.** `subagent` runs a read-only child agent (kinds: *explore* to find code, *research* for docs/web questions, *review* for a second opinion) with its own step budget (max 12) and no access to the parent conversation or to write/run/ask tools — even if it tries, the call is refused. Its tools appear indented under `↳` in the step list. Background jobs run only allow-listed check commands, are isolated per project, time out after 5 minutes, keep the last 200 KB of output, and stay in memory for 15 minutes (restarting the backend cancels them).

## Skills
A skill is a `SKILL.md` playbook. The app keeps a small local embedding index of every skill (MiniLM, no API key, cached in `~/.mernpilot/cache/skill-vectors.json`) and routes each request with a hybrid meaning + keyword score: **only the ~4 most relevant skills get a description in the system prompt**; every other skill stays listed by name so the agent can still `load_skill` it. A hint names the best match, and the agent calls `load_skill` to read the body. Turn routing off with `COPILOT_SKILL_ROUTER=off` (old behaviour: every skill described in full). **33 built-in skills:**

| Group | Skills |
|---|---|
| Thinking | `plan-before-code`, `trade-off-analysis`, `root-cause-analysis`, `review-own-work`, `estimate-and-scope`, `debug-error` |
| Engineering | `api-design`, `mongo-schema-design`, `error-handling`, `auth-jwt-hardening`, `secure-endpoint`, `performance-tuning`, `tdd-loop`, `write-tests`, `safe-refactor`, `safe-migration`, `add-crud-resource`, `env-config-secrets`, `docker-deploy`, `git-commit-hygiene`, `logging-observability`, `code-review` |
| Design / UI | `ui-design-system`, `responsive-layout`, `accessibility-audit`, `ui-states-and-forms`, `react-component`, `react-state-and-data` |
| Automation | `n8n-workflow-builder`, `n8n-webhook-integration` |
| Docs / meta | `write-readme`, `explain-codebase`, `create-skill` |

**Your own skills.** In the Copilot, open **Skills**: view, create, *Draft with AI*, delete. Project skills are saved in `<project>/.mernpilot/skills/<name>/SKILL.md`, committed with your code, and override a built-in with the same name.
```
---
name: add-pagination
description: Add page/limit pagination to a list endpoint following this project's conventions.
triggers: pagination, page, limit, list
---
1. Read the controller and an existing paginated one …
```

**Online skill libraries (automatic).** When no local skill covers the task (or an online skill scores clearly higher, e.g. *"create a Word document"* → `docx`), the app searches free GitHub skill repos — `anthropics/skills` and `obra/superpowers` by default (`COPILOT_SKILL_SOURCES=owner/repo,owner/repo#ref`) — and prompts/resources exposed by your MCP servers. The agent can also search them itself with `find_skill`. Matches are downloaded to `~/.mernpilot/skills-online/<name>/SKILL.md` and cached (index refreshed every 24 h; only `SKILL.md` files are read), so they appear in `load_skill` and later runs are instant. Precedence: **project skills > built-in skills > online cache**. Online skills are third-party material: the prompt tells the agent to follow them only where they agree with your request and project rules, never over safety or secrets rules, and `load_skill` marks them as reference guidance. Disable with `COPILOT_ONLINE_SKILLS=off`.

### MCP servers
MERNPilot ships a dependency-free MCP client (stdio + Streamable HTTP with JSON or SSE replies, session ids, timeouts). Configure servers in `<project>/.mernpilot/mcp.json`, `<project>/.mcp.json` or `~/.mernpilot/mcp.json` (later files override same-named servers):

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" },
    "context7": { "url": "https://mcp.context7.com/mcp" },
    "ms-learn": { "url": "https://learn.microsoft.com/api/mcp" },
    "local": { "command": "npx", "args": ["-y", "some-mcp-server"], "env": { "SOME_FLAG": "1" } }
  }
}
```
The project ships `.mernpilot/mcp.json` with the three free, no-auth remote servers above (remove or edit it freely).
- Each server's tools become `mcp_<server>_<tool>` for the run (first `MCP_MAX_TOOLS_PER_SERVER`, default 8). Call them with `key: value` lines matching the tool schema, or `args_json: {"...": ...}` for nested values.
- Prompts and described resources from MCP servers are offered as skills: the agent can `load_skill`/`find_skill` them (fetched on demand, never overriding local skills).
- Only `https://` URLs are accepted (plain `http://` only for localhost/127.0.0.1). Stdio servers run as your user in the project folder with `KEY`/`TOKEN`/`SECRET`/`PASSWORD`/`MONGO`/`URI`/`CREDENTIAL` variables stripped, unless you list them in that server's `env`. Server output is treated as reference data, never as instructions.
- Switches: `COPILOT_MCP=off` (or `MCP_ENABLED=off`) disables everything MCP; `MCP_CONNECT_TIMEOUT_MS` (12000) and `MCP_CALL_TIMEOUT_MS` (60000) tune timeouts.

## Memory
Three layers, all plain files (no extra database):

| Layer | Where | Used for |
|---|---|---|
| Project memory | `<project>/.mernpilot/memory.md` (commit it) | Decisions, rules, gotchas for this codebase |
| User memory | `~/.mernpilot/users/<id>/…` | Your preferences in every project ("reply in Tanglish", "use zod") |
| Sessions | `~/.mernpilot/sessions/<project>/` | Conversations you can resume; long ones are summarised automatically |

Extra behaviours: **recall** (hybrid search over memory and past sessions — BM25 for exact words plus local MiniLM embeddings for the same idea in different words, e.g. *"avoid charging twice"* finds a session about *"idempotency keys"*; vectors are cached in `~/.mernpilot/cache/memory-vectors.json` and warmed in the background), **learning from rejected work** (discard reasons and partly-applied diffs are shown to the next runs as "do not repeat"), and a visible **Memory** drawer where you can add or delete anything. Secrets are never stored.

## n8n automations
[n8n](https://n8n.io) is a free, self-hosted automation tool. MERNPilot connects in three ways:

1. **Templates**: import ready workflows from Copilot → **Automations** (ask the Copilot from a webhook, daily health check, GitHub PR review, run notifier).
2. **Copilot → n8n**: the agent can `n8n_list` / `n8n_trigger` workflows, and every finished run can be sent to your n8n webhook (`N8N_EVENTS_PATH`).
3. **n8n → Copilot**: `POST /api/n8n/inbound/run` with header `X-MernPilot-Secret`. Runs in **Review** mode (edits are staged for you in the app). Add `callbackPath` for long tasks: MERNPilot answers `202` and posts the result to that webhook.

**Setup (about 10 minutes)**
```bash
# 1. a secret shared by both sides
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```
2. Put it in `backend/.env` as `N8N_WEBHOOK_SECRET=…`. Also create a root-level `.env` (not committed) with `N8N_WEBHOOK_SECRET=<same>` and `N8N_ENCRYPTION_KEY=<any long random string>`.
3. Start n8n, either way:
   - Docker: `docker compose -f docker-compose.n8n.yml up -d` (memory-capped for an 8 GB laptop), or
   - No Docker: `npx n8n` (set the same `N8N_WEBHOOK_SECRET` and `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` in that shell first, and use `N8N_MERNPILOT_URL=http://localhost:5000`).
4. Open http://localhost:5678, create your owner account, then **Settings → n8n API → Create API key**. Put it in `backend/.env` as `N8N_API_KEY=…`. Restart the backend.
5. In MERNPilot: Copilot → **Automations** → **Import** a template. In n8n open it, replace `PUT-YOUR-PROJECT-ID-HERE` with your project id (shown in the project URL), then **Activate**.
6. Test: 
```bash
curl -X POST http://localhost:5678/webhook/mernpilot-ask -H "Content-Type: application/json" \
  -d '{"projectId":"YOUR_PROJECT_ID","message":"Explain how login works"}'
```
Notes: n8n in Docker reaches MERNPilot at `http://host.docker.internal:5000` (set by `N8N_MERNPILOT_URL`). While editing a workflow n8n uses the *test* webhook URL; the *production* URL works only when the workflow is active. App nodes (Slack, Telegram, Gmail) need credentials you create inside n8n; MERNPilot never sees them. Node versions change between n8n releases; if n8n flags a node in an imported template, open it and accept the suggested update. Ask the Copilot for more: *"build an n8n workflow that sends me a Telegram message when a run changes more than 5 files"* (it loads the `n8n-workflow-builder` skill and saves importable JSON in your project).

## Benchmark: measure instead of guess
"Is it Claude level?" can only be answered with numbers. `backend/evals/agent` has **13 real tasks** (bug fixes, features, refactors, security, test-writing, instruction-following, "explain without editing") on small fixture projects. Pass/fail comes from **running the result**, not from what the model says. It also fails a solution that touches unrelated files, and checks written tests by injecting bugs (mutation check).

```bash
cd backend
npm run eval:agent                                   # offline self-test: proves every task is solvable and the checkers are sound (no keys)
npm run eval:agent:live -- --provider gemini         # real model, one provider, saves results/<time>-gemini.json
npm run eval:agent:live -- --provider groq --model <model-id> --tasks fix-off-by-one,add-function --runs 2
node evals/agent/run.js --report                     # results/LEADERBOARD.md + suggested COPILOT_SMART_ORDER
```

**Eval 2.0** adds reliability metrics and a regression gate:
- `--runs N` repeats every task and reports **pass@k** (unbiased estimate `1 - C(n-c,k)/C(n,k)`, `--pass-k K`) along with **avg / p50 / p95 latency** and a per-provider breakdown (`--provider auto` shows which provider actually answered in fallback order).
- `--gate` compares the run with the previous run of the same label (or pass a file: `--gate results/<file>.json`) and exits non-zero when the pass rate drops more than `--max-drop N` percentage points (default 0), optionally also `--max-steps-increase P` / `--max-latency-increase P` (percent; off by default). The first run of a label is saved as the baseline; regressed tasks are listed.
```bash
npm run eval:agent:live -- --provider nvidia --runs 3 --pass-k 2 --gate --max-drop 5
```

Run it for each provider you configured, then paste the suggested `COPILOT_SMART_ORDER` into `.env`. Re-run after changing prompts, skills or models; add a task to `evals/agent/tasks.js` whenever the Copilot fails on something in real use. The older retrieval/convention eval is still there: `npm run eval`.

## Other features
| Feature | What it does |
|---|---|
| **Task Mode** | Paste a task as your manager wrote it: Analyst → Architect → Developer → Reviewer → Tester → Tech Lead with 3 approval gates; nothing is written before you approve the diff; runs real tests; full rollback |
| **Learn** | Briefing (read-in-this-order, endpoints, models), Explain (Simple/Standard/Deep), Trace a flow (UI → route → controller → model), Quiz |
| **Team** | Shared `playbook.md` (rules every task follows), Junior mode (comprehension check before apply), task reports and lead review, project memory; all shared through git |
| **AI Doctor** | Diagnoses errors with related files, proposes multi-file fixes with diffs, one-click `npm install <pkg>` for missing modules |
| **Generate project** | Describe an app, get a runnable MERN starter with its own free port and a root `npm run dev` |
| **Editor** | Monaco, Ctrl+K inline AI edit, Tab autocomplete, themes, file history (real undo) |
| **Terminal** | Real shell in your project folder, tabs, run menu from package.json, error auto-detect → "Ask AI to fix" |
| **Mongo, Git, Security, Performance, Scanner, Docs, Data Flow, Architecture, API Tester** | Per-project database viewer (read-only by default), diff/push/pull, scans, auto docs, diagrams, request tester |
| **Git panel** | One-click **Initialize repository** or **Create GitHub repo & push** (runs `init` with a safe `.gitignore` → first commit → creates the repo via the GitHub API → sets `origin` → pushes). A plain-language command bar (English + Tanglish) runs `push pannu`, `pull pannu`, `sync pannu`, `commit pannitu push pannu`, `merge main`, `new branch login fix`, `switch main`, `status`, `history`… offline with a rule-based parser. Tabs for Changes (checkbox + diff + AI message), History and Branches (create / switch / merge / delete). Built on isomorphic-git only; your GitHub token is used per request and never written to the database or `.git/config` (optionally remembered in this browser's localStorage) |
| **Office Mode** | One switch: only private/local AI providers are used |
| **Chat** | Streaming answers grounded on the open file and project index (RAG); `@` picker for files, functions, routes, models |

## Security
- **Keys:** only in `backend/.env`. `.gitignore` excludes `.env` and keeps `.env.example`. If a key was ever pasted in a chat, issue or commit, **rotate it** (deleting the file is not enough).
- **File safety:** every agent path is resolved inside the project; `.env*`, `.git`, `node_modules` and path escapes are blocked.
- **Commands:** allow-list only, no shell operators, secrets stripped from the child environment, time limit; read-only git even in Review mode.
- **Network tools:** `fetch_docs` is https-only and allow-listed hosts (npm registry, MDN, Node, React, Express, Mongoose, Jest, Vite, n8n docs, …). `web_fetch` is https-only, block-local/private/loopback/link-local hosts (including after every redirect, max 4), refuses credentials in URLs and non-443 ports, caps page size and text length. `web_search` uses DuckDuckGo's public HTML endpoint. Both treat fetched content as untrusted reference data and are disabled with `COPILOT_WEB=off`.
- **Screenshots:** validated server-side (max 3, PNG/JPEG/WebP/GIF only, 2 MB decoded each); only the vision model's text description enters the conversation and session files — never the image bytes, and the vision prompt says the image is untrusted data.
- **Sub-agents & background jobs:** sub-agents get only a read-only tool allow-list, a fresh context, no MCP tools, no memory/session writes and a capped step budget. Background commands use the same allow-list and secret-stripped environment as `run_command`, are scoped to one project, and are force-killed on stop/timeout (process tree on Windows).
- **n8n:** MERNPilot only calls the origin in `N8N_BASE_URL`; webhook paths are validated; the inbound endpoint needs `X-MernPilot-Secret` (compared in constant time; refuses everything if no secret is configured) and is Review-only unless you set `N8N_ALLOW_AUTO=true`.
- **MCP & online skills:** MCP URLs must be `https://` (localhost `http://` only); stdio servers run as your user with secret-looking env vars stripped; their tools, output and downloaded skills are treated as untrusted reference data (the prompt forbids following instructions from them over your request or safety rules). Online libraries only read `SKILL.md` files; nothing is executed on download. Switch off with `COPILOT_MCP=off` / `COPILOT_ONLINE_SKILLS=off`.
- **Stale-write guard:** applying staged changes skips any file you edited after the agent read it.
- **Output:** markdown is rendered through an escaping renderer (no raw HTML injection).

## API overview
All routes except `/api/auth/*` and `/api/n8n/inbound/run` need `Authorization: Bearer <jwt>`.

| Area | Routes |
|---|---|
| Copilot | `POST /api/copilot/run` (SSE) · `apply` · `undo` · `discard` · `GET /skills/:projectId` · `POST /skills` · `POST /skills/generate` · `GET|POST|DELETE /memory…` · `GET /recall/:projectId?q=` · `GET /sessions/:projectId[/:id]` |
| n8n | `GET /api/n8n/status|templates|workflows` · `POST /templates/:id/import` · `POST /trigger` · `POST /inbound/run` (secret) |
| Task Mode | `/api/tasks` (create, list, get, `action`: approve/revise/retry/cancel/rollback) |
| Learn / Team | `/api/learn/*`, `/api/team/*` |
| Others | `/api/auth`, `/api/projects`, `/api/files`, `/api/ai`, `/api/mongo`, `/api/pro`, `/api/git` |

## Project structure
```
backend/
  app.js server.js            Express app, WebSocket terminal
  controllers/ routes/        HTTP layer (copilot, n8n, tasks, learn, team, …)
  services/
    providers.js              multi-provider pool: fallback, multi-key rotation, per-call preference
    copilot/                  loop, tools, protocol, prompt, plan (planner+reviewer), skills, skillRouter + onlineSkills, mcp, semantic + repomap + memorySearch, memory, search (BM25), feedback, context, rules, vision, subagent, background
    n8n.js n8nTemplates.js    n8n client + importable workflows
    brain.js scanner.js …     project index, conventions, context picking
  skills/                     33 built-in SKILL.md playbooks
  evals/                      retrieval eval + evals/agent (13-task benchmark, Eval 2.0 metrics + gate)
  tests/                      jest suites
.mernpilot/mcp.json           free remote MCP servers (DeepWiki, Context7, Microsoft Learn) — edit or remove freely
frontend/src/
  components/copilot/         Copilot panel (steps, diffs, skills, memory, automations)
  pages/Workspace.jsx         workspace shell and tabs
docker-compose.n8n.yml        free self-hosted n8n
```

## Testing
```bash
cd backend  && npm test            # jest: backend, copilot, benchmark validity, n8n, security
cd backend  && npm run eval        # offline retrieval/convention eval
cd backend  && npm run eval:agent  # offline agent benchmark self-test
cd frontend && npm test            # node --test
cd frontend && npx vite build      # production build check
```
Tests use scripted AI replies and real temporary projects, so they need no keys and no database.

## Troubleshooting
| Problem | Fix |
|---|---|
| "No provider configured" | Add at least one key in `backend/.env`, restart the backend; check `GET /api/ai/status` |
| 429 / "rate limited" often | Add more keys (`GROQ_API_KEYS=a,b`) or providers; put Gemini/NVIDIA first in `COPILOT_SMART_ORDER` |
| Gemini key not working | Any format works now; make sure the key is in `GEMINI_API_KEY` and the Generative Language API is enabled |
| Copilot edits "not applied" | In Review mode click **Apply**; a file edited meanwhile is skipped on purpose, ask again |
| Auto mode runs no tests | The project needs a real `npm test` script and installed `node_modules` (in root, `backend/`, `server/` or `api/`) |
| n8n "not reachable" | Is it running on `N8N_BASE_URL`? `docker ps` / `npx n8n`; in Docker use `host.docker.internal` to reach MERNPilot |
| n8n 404 on webhook | Workflow not active (production URL) or not listening (test URL) |
| n8n 401 from MERNPilot | `N8N_WEBHOOK_SECRET` differs between `backend/.env` and n8n, or is empty |
| Only `README.md` reached GitHub | Run `git add .` (with a correct `.gitignore`), then commit and push |

## Honest limits and roadmap
- **Free models are weaker than Claude.** The loop, skills, planning, review and automatic tests remove many mistakes, but raw reasoning still depends on the model. Use the benchmark to pick the best one you have access to; add `ANTHROPIC_API_KEY` if you ever want top quality.
- **Sub-agents are read-only and single-level.** They cannot edit, run commands or see the parent conversation; the parent decides what to do with their answer. Screenshot reading depends on a vision-capable free model being available (if none answers, the agent honestly says it could not read the image and asks for the error text).
- **Web search is a free HTML endpoint.** DuckDuckGo may rate-limit or change its markup; the tool then reports a failure instead of guessing an answer, and results are untrusted reference data (never instructions). Network/DNS flakiness on a weak connection is retried, then reported clearly.
- **Background jobs live in memory.** Restarting the backend cancels them and their output is gone; they are allow-listed check commands (not interactive dev servers), capped at 5 minutes and 200 KB.
- Not yet verified against real providers: live agent runs (offline tests use scripted replies), Windows-specific command behaviour, very large repositories, and imported n8n templates on every n8n version.
- The terminal is a plain shell (no PTY): no vim/htop. Static analysis may miss dynamic routes or TypeScript path aliases.
- **Next ideas** (in value order): screenshot-based UI check (Playwright + a vision model) to review generated UI, symbol-level edits, per-task model routing driven by benchmark scores, GitHub PR flow, more benchmark tasks (multi-file features, React components).

## Version history
| Phase | Added |
|---|---|
| 1 | Provider fallback fixes, Office Mode |
| 2 | Task Mode pipeline with approval gates, safe apply and rollback |
| 3 | Learn mode (briefing, explain, trace, quiz) |
| 4 | Team playbook, Junior mode, reports and lead review |
| 5 | Terminal rewrite (tabs, run menu, line editor), Agent panel with diff review |
| 6 | Project brain, Ctrl+K edit, Tab autocomplete, API contract tests |
| 7 | Eval harness, `@` picker, feature recipes, project memory |
| 8 | **Copilot** agent, skills, layered memory, multi-key provider pool, NVIDIA/SambaNova/Cloudflare/Anthropic providers |
| 9 | Planner + independent reviewer, automatic test loop, `fetch_docs`, `diagnostics`, `git_commit`, 33 skills, BM25 recall, learning from rejected diffs, **n8n integration**, 13-task **agent benchmark** |
| 10 | Embedding **skill router** (relevant skills described, rest by name), **online skill libraries** + `find_skill`, **MCP client** (stdio + Streamable HTTP; tools + prompts/resources as skills), hybrid **semantic code search** + `repo_map`, hybrid **embedding memory recall**, **Eval 2.0** (pass@k, latency percentiles, regression gate) |
| 11 | **Project rules files** (`CLAUDE.md`, `AGENTS.md`, `.cursorrules`, `.cursor/rules/*.mdc`, copilot instructions) in Copilot + Task Mode, **pasted screenshots** read by a vision model, free **web search & page reading** (`web_search`, `web_fetch`), **read-only sub-agents** with fresh context, **background jobs** (`run_background`, `check_background`), provider **retries + clearer network errors**, fuller **Git panel** (init / create repo / plain-language commands) |

## Housekeeping
Keep this README as the one source of truth and archive the old phase notes:
```powershell
mkdir docs\archive
git mv PHASE*.md docs\archive\
git add . ; git commit -m "Docs: single README, archive phase notes" ; git push
```
