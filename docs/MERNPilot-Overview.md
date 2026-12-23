# MERNPilot AI — A Newcomer's Guide

> **One line:** MERNPilot is an AI coding workspace for MERN developers that runs on your own PC with free AI models. Open a project, and its Copilot reads your real code, thinks step by step, makes small verified edits, and tells you honestly what it checked.

- **Repository:** https://github.com/rajeshmerndeveloper-star/mernpilot
- **Main README:** [README.md](../README.md) (setup, every env variable, API, limits)
- **Presentation (PDF):** [MERNPilot-Presentation.pdf](MERNPilot-Presentation.pdf) · [HTML slides](MERNPilot-Presentation.html)
- **Claude analysis prompt:** [CLAUDE_ANALYSIS_PROMPT.md](CLAUDE_ANALYSIS_PROMPT.md)

---

## 1. What is MERNPilot?

MERNPilot is a **software workshop in one window** for people who build web apps with the **MERN stack** — **M**ongoDB (database), **E**xpress (backend framework), **R**eact (user interface) and **N**ode.js (server runtime).

Most AI coding tools are either:
- a chat box that cannot see your project and guesses at your code, or
- a paid cloud product that costs money every month and sends your code to a service.

MERNPilot takes a third path. It is a **local web app** you run on your laptop. It opens a folder from your disk and works on the **real files**, using **free AI provider tiers** (NVIDIA, Google Gemini, OpenRouter, Groq and others). The AI is wrapped in a careful **agent loop** with safety checks, so it behaves like a cautious junior teammate rather than an unpredictable auto-complete.

Around the Copilot, MERNPilot packs the everyday tools a MERN developer needs: a code editor, a real terminal, a Git panel that can create and push a GitHub repository, a MongoDB viewer, security and performance scanners, documentation and diagram generators, an API tester, learning tools and n8n automations.

**In short:** it is a free, local, MERN-focused alternative to premium AI coding agents — designed to run well on a modest laptop (8 GB RAM, no GPU).

---

## 2. The problem it solves

| Problem | What MERNPilot does instead |
|---|---|
| **Tools are scattered.** Editor, terminal, database viewer, Git client, API tester and docs live in different windows. | One browser workspace with tabs for all of them, all pointed at the same project folder. |
| **Generic AI chat guesses.** You paste snippets and it cannot see the rest of the repo. | The Copilot reads your real files, searches your code by keyword *and* meaning, and edits with small diffs. |
| **Premium AI tools cost money.** | Built for free AI tiers, with a fallback pool so one rate limit does not stop your work. |
| **Auto-edit feels risky.** | Review mode stages every change as a diff until you approve it. Auto mode snapshots first and offers Undo. Safety rails block secrets, unsafe files and unknown commands. |
| **Weak laptops struggle.** | AI runs in the cloud on free tiers; only a tiny embedding model runs on the CPU, and memory is stored as plain files instead of an extra database. |

---

## 3. Who is it for?

- **Students** learning MERN: use Learn Mode to get briefings, explanations, request traces and quizzes on your own project instead of textbook samples.
- **MERN developers** who want an agent that reads before it edits, verifies its work, and shows diffs.
- **Freelancers and small teams**: Task Mode breaks a big request into stages with approval gates; a shared playbook keeps rules consistent through Git.
- **Anyone on an 8 GB laptop**: no GPU, no Docker required for the core app (Docker is optional, only for n8n).

---

## 4. What can you do with it? (feature tour)

| Area | What it does |
|---|---|
| **✨ Copilot** | The main AI agent: plans, reads code, edits files, runs checks, reviews its diff and reports honestly. Supports Review and Auto modes. |
| **📋 Task Mode** | Paste a task as a manager would write it. Six roles (Analyst → Architect → Developer → Reviewer → Tester → Tech Lead) work through it with **3 approval gates**, real tests and full rollback. |
| **🎓 Learn Mode** | **Briefing** (what to read first, endpoints, models), **Explain** (Simple / Standard / Deep), **Trace** a flow (UI → route → controller → model) and **Quiz**. |
| **👥 Team** | A shared `playbook.md` of rules every task follows, Junior mode (comprehension check before applying), task reports and lead review. Shared through Git. |
| **🩺 AI Doctor** | Diagnoses errors with related files, proposes multi-file fixes with diffs, and offers one-click `npm install` for missing packages. |
| **✨ Generate project** | Describe an app in words and get a runnable MERN starter on its own free port. |
| **📝 Editor** | Monaco (the VS Code editor) with Ctrl+K inline AI edits, Tab autocomplete, themes and real file history / undo. |
| **⚡ Terminal** | A real shell in your project folder with tabs, a run menu built from `package.json`, error detection and a one-click "Ask AI to fix". |
| **🌿 Git panel** | Initialize a repository, create a GitHub repo and push in one flow, view history, create/switch/merge branches, and run everyday commands in plain English or Tanglish ("push pannu", "merge main", "commit pannitu push pannu"). |
| **🗄️ MongoDB viewer** | Browse databases, collections and documents without leaving the app (read-only by default). |
| **🔒 Security scanner** | Finds risky patterns in your code and turns findings into one-click Copilot prompts. |
| **📈 Performance analyzer** | Spots slow queries, heavy components and bundle smells. |
| **📄 Docs & diagrams** | Generate project docs, architecture maps and data-flow graphs (React Flow), plus an API tester and project scanner. |
| **💬 Chat** | Streaming answers grounded on the open file and project index, with an `@` picker for files, functions, routes and models. |
| **⚙️ n8n automations** | Import ready workflow templates, let the Copilot trigger n8n workflows, or let n8n call MERNPilot through a secret-protected webhook. |
| **🏢 Office Mode** | One switch that restricts everything to private/local AI providers, so company code never leaves your network. |

---

## 5. Inside the Copilot: how the AI works

The Copilot is **not a single prompt**. It is an **agent loop**: the model thinks, uses a tool, reads the real result, and decides what to do next — until the task is done or the step budget runs out.

### 5.1 The loop in seven steps

1. **Plan** (big requests only) — a planning pass lists assumptions, steps, risks and how to verify success.
2. **Think → act → observe** — each turn starts with a short `<thought>` (goal, known, unknown, next), then the model calls a tool and reads the real output.
3. **Read before edit** — `edit_file` refuses a file the agent has not read. Edits are small SEARCH/REPLACE blocks; the result must parse and its relative imports must resolve, or the edit is rejected.
4. **Verify** — syntax checks always run; in Auto mode the project's own diagnostics (tsc / eslint / `node --check`) and tests run automatically, up to 3 times, and failures are sent back to the agent to fix.
5. **Independent review** — a separate AI call reads the diff like a strict reviewer. Real bugs go back to the agent once; risks are shown to you.
6. **Honest report** — what changed, how it was verified, what was *not* verified, and assumptions.
7. **Learn** — durable lessons are saved to memory (visible and deletable). Your rejected changes teach the next run.

### 5.2 Review mode vs Auto mode

| | **Review** (default) | **Auto** |
|---|---|---|
| Where edits go | Staged in memory as diffs | Written straight to disk after a snapshot |
| Your control | Tick the files to keep → Apply, or Discard with an optional reason | One-click Undo from history |
| Checks | Read-only Git only | Allow-listed checks and tests run automatically |
| Extra guard | Stale-write guard skips files you changed in the meantime | Failures are fed back until checks pass (up to 3 tries) |

### 5.3 Tools the Copilot can use

The model talks to tools through a plain-text protocol (`<thought>` + `<tool>`), so it works with free OpenAI-compatible models that do not support native tool calling.

| Group | Tools | What they are for |
|---|---|---|
| **Understand** | `project_overview`, `list_dir`, `find_files`, `repo_map`, `search_code`, `read_file` | Look before acting. `repo_map` is a compact map of files and exported symbols; `search_code` combines keyword (BM25) and local MiniLM meaning search, so `semantic: true` finds code even when the words differ. |
| **Change & verify** | `edit_file`, `write_file`, `check_syntax`, `diagnostics`, `run_command` | Small, checked edits; allow-listed checks only (tests, lint, build, tsc, `node --check`, read-only Git). |
| **Background jobs** | `run_background`, `check_background` | Start a slow test/build in the background (Auto mode only) and collect its output later. Capped at 5 minutes, last 200 KB kept, in memory for 15 minutes. |
| **Knowledge** | `fetch_docs`, `web_search`, `web_fetch` | Read allow-listed official docs, search the web with DuckDuckGo (no API key), or read a public https page when the answer is not in your code. Fetched content is treated as untrusted reference data. |
| **Teamwork** | `subagent` | Ask a focused side-question to a **read-only helper with its own fresh context** (explore / research / review). Only its final answer comes back, keeping the main conversation small. |
| **Plan & remember** | `todo`, `ask_user`, `remember`, `recall` | Plan steps, ask one clarifying question, save and retrieve durable notes. |
| **Skills** | `load_skill`, `find_skill` | Load a local/built-in playbook or search online skill libraries. |
| **Automation & Git** | `git_commit`, `n8n_list`, `n8n_trigger` | Commit only the files the agent changed (on a `mernpilot/<topic>` branch, Auto only), list and trigger n8n workflows. |
| **MCP** | `mcp_<server>_<tool>` | Tools, prompts and resources from your configured MCP servers. |

### 5.4 New in Phase 11 (the latest upgrade)

- **Project rules files** — drop `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.github/copilot-instructions.md`, `.mernpilot/rules.md`, `.cursor/rules/*.mdc` or `.mernpilot/rules/*.md` in the project. Copilot and Task Mode follow them automatically (up to 8 KB per run; Task Mode gets the first 4 KB). A `📜 Project rules` chip shows which files were loaded. Rules are guidance only — safety rules can never be overridden.
- **Paste a screenshot** — `Ctrl+V`, drag-and-drop or click 📎 in the Copilot box (up to 3 PNG/JPEG/WebP/GIF images, 2 MB each; large images are scaled down in the browser). A vision-capable model reads the image once and adds its description as a tool step (`📸 read_screenshot`). Error screenshots, stack traces and UI pictures work even when the main text model cannot see images. Image bytes never enter chat history, session files or the database.
- **Free web search and page reading** — `web_search` uses DuckDuckGo's public HTML endpoint; `web_fetch` reads public https pages with private-network/SSRF blocking. `COPILOT_WEB=off` disables both.
- **Read-only sub-agents** — `subagent` explores, researches or reviews in a fresh context with at most 12 steps and no access to write/run tools. Its steps appear indented under `↳` in the step list.
- **Background jobs** — start slow checks and collect results later without blocking the chat.
- **Provider retries and clearer errors** — network hiccups are retried, and messages explain what failed.
- **Fuller Git panel** — initialize, create a GitHub repo and push, plus plain-language commands in English and Tanglish.

### 5.5 Other rails that keep the agent honest

- Loop and repeat guards, a step/time budget, context compaction for long tasks, and a wrap-up with an honest summary when steps run out.
- `@file` mentions or the open editor file are pre-loaded into context.
- Weak free models sometimes return malformed tool calls; the loop retries and degrades gracefully instead of crashing.

---

## 6. Skills: reusable playbooks

A **skill** is a `SKILL.md` file that teaches the agent *how* to do a kind of task (for example, "add a CRUD resource" or "audit accessibility").

- **33 built-in skills**, grouped as:
  - **Thinking:** `plan-before-code`, `trade-off-analysis`, `root-cause-analysis`, `review-own-work`, `estimate-and-scope`, `debug-error`
  - **Engineering:** `api-design`, `mongo-schema-design`, `error-handling`, `auth-jwt-hardening`, `secure-endpoint`, `performance-tuning`, `tdd-loop`, `write-tests`, `safe-refactor`, `safe-migration`, `add-crud-resource`, `env-config-secrets`, `docker-deploy`, `git-commit-hygiene`, `logging-observability`, `code-review`
  - **Design / UI:** `ui-design-system`, `responsive-layout`, `accessibility-audit`, `ui-states-and-forms`, `react-component`, `react-state-and-data`
  - **Automation:** `n8n-workflow-builder`, `n8n-webhook-integration`
  - **Docs / meta:** `write-readme`, `explain-codebase`, `create-skill`
- **Smart routing:** a small local embedding index (MiniLM, CPU only, no API key) picks the **~4 most relevant skills** for each request; all other skills stay listed by name so the agent can still load them. Turn it off with `COPILOT_SKILL_ROUTER=off`.
- **Your own skills:** create them in the 🧩 Skills panel or save `<project>/.mernpilot/skills/<name>/SKILL.md`. Project skills override built-ins with the same name and travel with your repository.
- **Online skill libraries:** when no local skill fits, the app can search free GitHub skill repos (`anthropics/skills`, `obra/superpowers`) and cache matching `SKILL.md` files under `~/.mernpilot/skills-online/`. Third-party material is marked as reference guidance and never overrides your request or safety rules. Disable with `COPILOT_ONLINE_SKILLS=off`.
- **MCP servers:** a built-in, dependency-free **Model Context Protocol** client (stdio + Streamable HTTP). Configure servers in `<project>/.mernpilot/mcp.json`, `<project>/.mcp.json` or `~/.mernpilot/mcp.json`. The repo ships three free, no-auth remote servers (DeepWiki, Context7, Microsoft Learn). Their tools appear as `mcp_<server>_<tool>`, and their prompts/resources can be loaded like skills. Disable with `COPILOT_MCP=off`.

---

## 7. Memory: it gets to know your project

Memory is stored as **plain files** — no extra database and nothing to install.

| Layer | Where it lives | What it remembers |
|---|---|---|
| **Project memory** | `<project>/.mernpilot/memory.md` (commit it with your code) | Decisions, rules and gotchas for this codebase |
| **User memory** | `~/.mernpilot/users/<id>/…` | Your preferences across every project (for example, "reply in Tanglish") |
| **Sessions** | `~/.mernpilot/sessions/<project>/` | Resumable conversations; long ones are summarised automatically |

**Hybrid recall:** `recall` searches memory and past sessions using both exact keywords (BM25) and meaning (local MiniLM embeddings), so "avoid charging twice" can find a note about "idempotency keys". Vectors are cached in `~/.mernpilot/cache/`. The agent also learns from **rejected diffs** (your discard reasons are shown to future runs as "do not repeat"). A visible 🧠 Memory drawer lets you add or delete anything. **Secrets are never stored.**

---

## 8. Tech stack at a glance

| Layer | Technology | Why it is used |
|---|---|---|
| **Frontend** | React 18 + Vite 5 | Fast dev server and simple single-page workspace |
| | Monaco Editor (`@monaco-editor/react`) | The VS Code editing experience |
| | xterm.js (`@xterm/xterm`) | Terminal UI in the browser |
| | React Flow + dagre | Architecture and data-flow diagrams |
| | axios, react-router-dom, react-hot-toast | HTTP calls, routing, notifications |
| **Backend** | Node.js 20+ (22 recommended) + Express 4 | REST API, SSE streaming and WebSocket server |
| | MongoDB + Mongoose 8 | Stores MERNPilot's own data: users, projects, tasks, history |
| | JWT (`jsonwebtoken`) + `bcryptjs` | Login and password hashing |
| | `express-rate-limit` + `cors` | Basic abuse protection |
| | `ws` | WebSocket terminal sessions |
| | `openai` SDK | One client for every OpenAI-compatible AI provider |
| | `@xenova/transformers` | Runs the small MiniLM embedding model locally on CPU |
| | `isomorphic-git` | Git operations without needing the Git binary |
| | `@babel/parser` + `@babel/traverse`, `diff` | Code parsing and diffing for edits and reviews |
| | Jest + nodemon | Backend tests and dev auto-reload |
| **AI providers** | NVIDIA NIM, Google Gemini, OpenRouter, Groq (preferred free-first order) | Main free model pool |
| | SambaNova, Cerebras, Cloudflare Workers AI, Mistral, Together, DeepSeek | Extra optional providers |
| | Ollama / private endpoint | Local or company-approved models (used by Office Mode) |
| | Anthropic (paid, optional) | Optional top-quality models when a key is set |
| **Integrations** | n8n (self-hosted, optional Docker compose included) | Automation workflows and webhooks |
| | MCP (stdio + Streamable HTTP) | External tools and knowledge servers |
| | DuckDuckGo public HTML endpoint | Free web search, no API key |
| **Storage** | MongoDB + plain files in `<project>/.mernpilot/` and `~/.mernpilot/` | App data plus portable memory, skills and sessions |

**Repository size today:** 17 controllers, 13 route files, 34 backend service modules (21 of them in `services/copilot/`), 8 Mongoose models, 33 skills, 34 backend test suites, 13 live benchmark tasks and 22 frontend component groups.

---

## 9. How the pieces fit together

```
┌──────────────────────────── Your browser (React + Vite) ────────────────────────────┐
│  Copilot panel (streaming steps)  ·  Editor  ·  Terminal  ·  Git  ·  Mongo viewer   │
│  Learn Mode  ·  Task Mode  ·  Team  ·  Scanner  ·  Security  ·  Docs  ·  Automations │
└───────────────┬────────────────────────────────────────────────┬────────────────────┘
                │ REST + SSE (streaming)                         │ WebSocket (terminal)
                ▼                                                ▼
┌──────────────────────────── Express API (Node.js, port 5000) ───────────────────────┐
│  JWT auth  ·  rate limiting  ·  controllers + routes                                 │
│                                                                                      │
│  services/copilot/   loop · tools · protocol · prompt · plan (planner + reviewer)    │
│                      skills · skillRouter · onlineSkills · mcp · semantic · repomap  │
│                      memorySearch · memory · search (BM25) · rules · vision         │
│                      subagent · background · feedback · context                      │
│  services/           providers · taskPipeline · git · n8n · brain · scanner · …      │
└───────┬───────────────────────┬──────────────────────┬───────────────────────────────┘
        │                       │                      │
        ▼                       ▼                      ▼
  Your project folder     AI provider pool       MongoDB (app data) + plain files
  (real files on disk)    NVIDIA · Gemini         ~/.mernpilot  (user, sessions, cache)
                          OpenRouter · Groq …    <project>/.mernpilot (memory, skills)
                          fallback · retries     n8n · MCP servers · DuckDuckGo
```

**A key design choice: dependency injection.** The Copilot loop receives its AI client, skills, memory and tools as dependencies. That is why the test suite can run the whole agent with scripted AI replies — no API keys, no network and no database needed.

---

## 10. Free AI providers and the fallback pool

MERNPilot talks to any **OpenAI-compatible** provider. You need at least **one** free API key in `backend/.env`; more keys make it more reliable.

| Provider | Key variable | Notes |
|---|---|---|
| **NVIDIA NIM** | `NVIDIA_API_KEY` | Large open coding models; free for prototyping |
| **Google Gemini** | `GEMINI_API_KEY` | Large context, generous free tier — good for big agent steps |
| **OpenRouter** | `OPENROUTER_API_KEY` | Many `:free` models; low daily cap |
| **Groq** | `GROQ_API_KEY` | Very fast, small token limit — best for small helper calls |
| SambaNova, Cerebras | `SAMBANOVA_API_KEY`, `CEREBRAS_API_KEY` | Fast open models; check current free-tier terms |
| Cloudflare Workers AI | `CLOUDFLARE_API_KEY` + account id + models | Daily free allowance |
| Mistral, Together, DeepSeek | `MISTRAL_API_KEY`, `TOGETHER_API_KEY`, `DEEPSEEK_API_KEY` | Optional |
| Ollama / private endpoint | `OLLAMA_MODEL`, `PRIVATE_API_BASE_URL` | Local or company-approved |
| Anthropic (paid, optional) | `ANTHROPIC_API_KEY` | Tried first when set |

**How the pool stays useful:**
- **Automatic fallback:** if one provider is rate-limited or down, the next answers.
- **Multiple keys:** `GROQ_API_KEYS=key1,key2,key3` rotates keys before switching provider.
- **Smart vs fast routing:** big agent steps prefer providers with large limits; small summaries go to the fastest. Control it with `COPILOT_SMART_ORDER` and `COPILOT_FAST_ORDER`.
- **Retries, cooldowns and clear network errors** so weak connections fail gracefully.
- **Vision filtering:** screenshot reading picks a vision-capable model by model id (for example NVIDIA Nemotron VL, Gemini Flash, OpenRouter `:free` vision models). If a model refuses images, it is skipped for a while — never for text requests.
- **Office Mode:** `OFFICE_MODE=true` restricts everything to local/private providers.
- **Don't guess which model is best — measure it.** Run the benchmark for each provider and copy the suggested provider order into `.env`.

---

## 11. Running it on your own laptop

### You need
- **Node.js 20+** (22 recommended) and npm
- **MongoDB** running locally, or a free MongoDB Atlas cluster
- **Git** (optional but recommended)
- **At least one free AI key** (NVIDIA, Gemini, OpenRouter or Groq)
- Windows, macOS or Linux. No GPU required.

### Steps

```bash
# 1. Clone
git clone https://github.com/rajeshmerndeveloper-star/mernpilot.git
cd mernpilot

# 2. Backend  → http://localhost:5000
cd backend
npm install
# Windows PowerShell: copy .env.example .env   |   macOS/Linux: cp .env.example .env
# Edit .env: set MONGO_URI, JWT_SECRET and at least ONE AI key
npm run dev

# 3. Frontend → http://localhost:3000  (in a second terminal)
cd ../frontend
npm install
npm run dev
```

Create a strong JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Your first five minutes in the app

1. Open **http://localhost:3000** and register.
2. Click **New project** → enter the full path of any MERN project on your PC, or choose **Generate with AI**.
3. Open the project and switch to the **✨ Copilot** tab.
4. Try: *"Explain how login works in this project."* Then ask for a small fix and review the staged diff.
5. Extras: paste an error screenshot with `Ctrl+V`, drop a `CLAUDE.md` / `AGENTS.md` with your rules, or open the **Git** tab to push to GitHub.

### The most important `.env` settings

| Variable | Why |
|---|---|
| `MONGO_URI` | MERNPilot's own database |
| `JWT_SECRET` | Signs login tokens — use 32+ random characters |
| One or more provider keys | The AI brain (e.g. `NVIDIA_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`) |
| `AI_PROVIDER_ORDER`, `COPILOT_SMART_ORDER`, `COPILOT_FAST_ORDER` | Provider priority |
| `COPILOT_MAX_STEPS` (default 25), `COPILOT_PLAN`, `COPILOT_REVIEW` | Agent budget and passes |
| `COPILOT_WEB=off`, `COPILOT_MCP=off`, `COPILOT_ONLINE_SKILLS=off`, `COPILOT_SKILL_ROUTER=off` | Turn optional features off |
| `OFFICE_MODE=true` | Only private/local providers |
| `N8N_*`, `GITHUB_TOKEN`, `MERNPILOT_HOME` | Optional integrations and storage |

`backend/.env.example` lists every option with comments. **Never commit `backend/.env`.**

---

## 12. Security and safety

- **Keys stay local.** Only in `backend/.env`, which is git-ignored. If a key was ever pasted into a chat, issue or commit, rotate it — deleting the file is not enough.
- **File jail.** Every agent path is resolved inside the project. `.env*`, `.git`, `node_modules` and path escapes are blocked.
- **Commands are allow-listed.** No shell operators, secrets stripped from the child environment, time limits, read-only Git in Review mode even for background jobs.
- **Safe network tools.** `fetch_docs` is https-only and host-allow-listed. `web_fetch` is https-only, blocks private/loopback/link-local hosts (including after every redirect), refuses credentials in URLs and non-443 ports, caps page size and text length. Search and fetched pages are **untrusted reference data, never instructions**.
- **Screenshots are validated server-side** (max 3, PNG/JPEG/WebP/GIF, 2 MB each decoded). Only the vision model's text description enters the conversation and session files — never image bytes.
- **Sub-agents and background jobs are locked down.** Sub-agents are read-only, single-level, have no MCP tools, no memory/session writes and a capped step budget. Background jobs use the same allow-list and secret-stripped environment, are scoped per project, and are force-killed on stop/timeout (including the process tree on Windows).
- **n8n is guarded.** The inbound endpoint needs `X-MernPilot-Secret` (constant-time comparison; refuses everything if no secret is set) and runs in Review mode unless you opt into `N8N_ALLOW_AUTO=true`.
- **MCP and online skills are treated as untrusted.** MCP URLs must be https (localhost http allowed), stdio servers run with secret-looking env vars stripped, and downloaded skills are only `SKILL.md` files, never executed.
- **Stale-write guard.** Applying staged changes skips any file you edited after the agent read it.
- **Safe rendering.** Markdown goes through an escaping renderer, so raw HTML injection is not possible.
- **Git tokens are per-request.** The Git panel never writes your GitHub token to the database or `.git/config` (optionally remembered only in this browser's localStorage).

---

## 13. Quality: tested and measured

| Check | Result / size |
|---|---|
| Backend Jest suites | **34 suites — 348 passing, 2 skipped** |
| Frontend logic tests (`node --test`) | **26 passing** (stream folding, line editor, diff, mentions) |
| Built-in skills | **33** `SKILL.md` playbooks |
| Agent benchmark | **13 live tasks** in `backend/evals/agent` |

- **Tests need no keys and no database.** Backend tests use scripted AI replies and real temporary project folders.
- **Eval 2.0** is a real benchmark for coding agents. Tasks cover bug fixes, features, refactors, security, test writing, instruction following and "explain without editing". Pass/fail comes from **running the result**, not from what the model says. It fails solutions that touch unrelated files, and verifies written tests by injecting bugs.
- Reports include **pass@k** reliability, average / p50 / p95 latency and per-provider breakdown. A **regression gate** (`--gate`) exits non-zero when the pass rate drops versus the previous run.

```bash
cd backend
npm test                 # Jest suites
npm run eval:agent       # offline benchmark self-test (no keys)
npm run eval:agent:live -- --provider gemini   # real model run
node evals/agent/run.js --report               # leaderboard + suggested provider order

cd ../frontend
npm test && npm run build
```

---

## 14. Honest limits

MERNPilot is powerful for a free, local tool, but it is honest about what it is not:

- **Free models are weaker than paid frontier models.** The agent loop, skills, planning, review and automatic tests remove many mistakes, but raw reasoning still depends on the model. Use the benchmark to pick the best free model you have.
- **Local, single-user tool.** It runs on your PC beside your projects; it is not a hosted multi-tenant service.
- **Sub-agents are read-only and single-level.** Screenshot reading needs a vision-capable free model; if none answers, the agent says it could not read the image and asks for the error text.
- **Web search is a free HTML endpoint.** DuckDuckGo may rate-limit or change its markup; the tool then reports a failure instead of guessing.
- **Background jobs live in memory.** Restarting the backend cancels them; they are allow-listed checks, not interactive dev servers.
- **Terminal is a plain shell** (no PTY), so full-screen tools like vim or htop do not work.
- **Not yet stress-tested** on very large repositories, or against every n8n release / every free provider. Static analysis may miss dynamic routes or TypeScript path aliases.
- **Live agent runs are mostly tested with scripted replies** in the automated suite; run the live benchmark with your own keys to see real-model behaviour.

---

## 15. Roadmap: where it can go next

1. **Screenshot-based UI check** — Playwright plus a vision model reviews generated UI.
2. **Symbol-level edits** — faster, safer changes in large files.
3. **Per-task model routing** driven by benchmark scores.
4. **GitHub PR flow** — open and review pull requests from inside the app.
5. **More benchmark tasks** — multi-file features and React components.

---

## 16. Where to look in the repository

| Path | What lives there |
|---|---|
| `README.md` | The single source of truth: setup, configuration, features, security, API, limits |
| `backend/services/copilot/` | The agent brain: loop, tools, prompt, parsing protocol, planner/reviewer, skills, memory, search, rules, vision, subagent, background |
| `backend/services/providers.js` | Multi-provider pool: fallback, key rotation, retries, cooldowns, vision filtering |
| `backend/services/` | Everything else: Git, n8n, task pipeline, project brain, scanners, etc. |
| `backend/controllers/`, `routes/`, `models/` | HTTP layer and MongoDB models |
| `backend/skills/` | 33 built-in `SKILL.md` playbooks |
| `backend/tests/` | Jest test suites (no keys needed) |
| `backend/evals/agent/` | 13-task coding-agent benchmark + Eval 2.0 |
| `frontend/src/pages/Workspace.jsx` | The workspace shell and tabs |
| `frontend/src/components/` | 22 component groups (Copilot, Editor, Terminal, Git, Learn, Task Mode, …) |
| `docs/` | This guide, the slide deck (HTML + PDF) and the Claude analysis prompt |
| `.mernpilot/` | Project memory and MCP server config (safe to commit) |
| `docker-compose.n8n.yml` | Optional self-hosted n8n, memory-capped for an 8 GB laptop |

**Old `PHASE*.md` files** in the root are historical notes from earlier development phases; the README and this guide describe the current state.

---

## 17. Glossary for newcomers

| Term | Simple meaning |
|---|---|
| **MERN** | MongoDB + Express + React + Node.js — a popular JavaScript stack for web apps |
| **Local-first** | The app and your code live on your own computer; cloud services are only used for AI answers (and can be replaced with local models) |
| **Agent loop** | An AI that repeats *think → use a tool → read the result* instead of answering in one shot |
| **Tool** | A function the AI can call (read a file, run a check, search the web) |
| **SEARCH/REPLACE edit** | Asking the AI for a small exact text swap instead of rewriting a whole file |
| **Provider pool** | A list of AI services tried in order until one works |
| **OpenAI-compatible** | Services that speak the same API format as OpenAI, so one client can talk to many providers |
| **Embedding** | A list of numbers representing meaning; lets search find "idempotency keys" when you type "avoid charging twice" |
| **MiniLM** | A tiny language model that runs on a normal CPU to create those embeddings |
| **BM25** | Classic keyword-ranking search algorithm |
| **Hybrid search** | Combining keyword search (BM25) with meaning search (embeddings) |
| **RAG** | Retrieval-Augmented Generation — look up relevant code first, then let the AI answer |
| **Skill** | A `SKILL.md` playbook that tells the agent how to do a task well |
| **MCP** | Model Context Protocol — a standard way to plug external tools and data into AI apps |
| **n8n** | A free, self-hosted workflow automation tool ("if this happens, do that") |
| **SSE** | Server-Sent Events — how the Copilot streams each step to your browser live |
| **WebSocket** | A two-way live connection used by the terminal |
| **isomorphic-git** | A Git implementation written in JavaScript, so the Git panel does not need the Git program |
| **JWT** | JSON Web Token — a signed token that proves you are logged in |
| **SSRF guard** | Blocking the server from being tricked into fetching internal/private network addresses |
| **pass@k** | The chance that at least one of *k* attempts succeeds — a reliability measure for AI agents |
| **Sub-agent** | A helper AI with its own fresh, limited context and read-only tools |

---

## 18. Quick FAQ

**Is it free?** The app is free and open source. AI usage depends on the free tiers of NVIDIA, Gemini, OpenRouter, Groq and others; optional paid providers exist only if you add a key yourself.

**Do I need a GPU?** No. The large models run in the cloud on free tiers; only the small MiniLM embedding model runs locally on the CPU.

**Does my code get uploaded?** Your project files stay on your disk, but relevant snippets are sent to the AI provider you configured so it can answer. If code must never leave your network, enable **Office Mode** and use Ollama or a private endpoint.

**Will it edit my files without asking?** In the default **Review** mode, no — changes are staged as diffs until you click Apply. In **Auto** mode it edits immediately but saves a snapshot first and offers Undo.

**Can I use my existing project?** Yes. Create a project with the full path of any folder; you can also generate a new MERN starter with AI.

**Can it push to GitHub?** Yes, through the Git panel: initialize, create a GitHub repo and push, with your token used per request and never saved to the repo.

**Can it work with multiple AI providers?** Yes — add several keys and the pool rotates keys and falls back automatically when one is rate-limited.

---

*This guide explains MERNPilot in simple English for newcomers. For exact configuration details, always check the [README](../README.md).*
