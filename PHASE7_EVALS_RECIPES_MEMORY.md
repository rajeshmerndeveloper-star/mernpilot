# Phase 7 — Measure accuracy, easier typing, project memory

## 7.1 Eval harness (`backend/evals/`)
- `npm run eval` — offline, no AI keys, ~2s. Builds a small realistic shop project and scores:
  retrieval recall (did the brain put the right files in the AI's context, 14 cases), pinned file first (@mention / open file),
  conventions detected (6), suggestions found / false alarms (7). Writes `evals/last-run.json`, compares with `evals/baseline.json`,
  exits 1 on any drop. `npm run eval:live` also asks the real AI to do 4 inline edits and checks them mechanically (needs keys).
- `tests/evals.test.js` runs the offline eval inside `npm test`, so a prompt/retrieval change that makes context worse fails the build.
- Add a case to `evals/cases.js` whenever the AI gets something wrong in real use.
- It already found two real weaknesses, now fixed: retrieval ignored file *content* ("save the token…" never found `api.js`; plural "passwords"
  missed `User.js`), and the conventions text only showed `err(res …)` instead of `ok(res …)` / `err(res …)`.

## 7.2 `@` picker + Feature recipes
- Chat: type `@` → dropdown of files, functions, API routes and models (`GET /api/ai/symbols/:projectId?q=`). Arrow keys / Enter / Tab pick, Esc closes.
  The pick inserts a project path, which the chat backend already turns into forced context.
- Task Mode start screen: "Common jobs" — Full CRUD, one endpoint, protect routes, pagination, validation, tests, new page.
  Answer 1–2 questions → a precise task text lands in the task box (`GET /api/ai/recipes/:projectId`, `POST /api/ai/recipes/build`).
  Deterministic (no AI call): uses your real models, route files, conventions and an existing file as the pattern to copy.

## 7.3 Project memory (`.mernpilot/memory.md`, git-shared)
- Team tab → Memory: add decision / rule / gotcha lines; delete any. Max 150 entries; old automatic ones are dropped first.
- Injected into Analyst, Architect, Developer, Reviewer and into chat. Human entries always; automatic task records only when relevant.
- After a Task Mode task is applied, one factual line is recorded (title, files, checks passed/failed, auto-fix rounds). No AI involved.
- A broken/unreadable memory file never fails a task.

## Tests
Backend 19 suites / 84 tests, frontend 17 tests, `vite build` OK, offline eval 100/100/100/100.
Chromium smoke (mocked API): @ picker (open, filter, pick, Esc, e-mail is not a mention), Recipes (open, build, text lands), Memory tab (list, add, remove).

## Also
- Removed dead CSS in AIChat.css that caused the build warning.

## Not verified
Real AI answers with these prompts (run `npm run eval:live` with your keys), real project at scale, Tab ghost text, terminal, Windows.
