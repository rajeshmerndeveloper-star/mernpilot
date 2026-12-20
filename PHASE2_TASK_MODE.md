# Phase 2 — Task Mode

Open a project → **🎯 Task Mode** tab → paste the task exactly as your manager gave it → Start.

## Pipeline
Analyst → Architect → Developer → Reviewer → Tester → Tech Lead

| Gate | You decide | Nothing happens until you approve |
|---|---|---|
| 1 after Analyst | Is the task understood? Answer its questions | Architect does not start |
| 2 after Architect | Do you agree with the plan / files? | Developer does not start |
| 3 after Reviewer | Read the diff + review | **No file is written to disk before this** |

After Gate 3: files are applied (each one snapshotted into File History) → syntax check + the project's
own `npm test` (backend/ or frontend/ — only where the changed files are, and only if a real test script
and node_modules exist) → if it fails, the Developer gets the failure output and fixes it (max 3 rounds,
only the already-approved files) → Tech Lead writes: what was done, how it was verified (and what was NOT),
a status update to say to your manager, concepts to learn, a commit message.

Always available: **Roll back all changes** (restores originals, deletes files the task created).

## Safety rules built in
- Never touches `.env*` (except `.env.example`), `node_modules`, `.git`; paths cannot escape the project.
- Developer uses SEARCH/REPLACE blocks (small diffs, cheap on free-model tokens); placeholders like
  "... existing code ..." and truncated full-file rewrites are rejected and re-asked.
- Auto-fix cannot touch files outside the approved change set.
- Office Mode (topbar) applies to Task Mode too — the task shows a 🔒 badge.

## API
`POST /api/tasks` · `GET /api/tasks?projectId=` · `GET /api/tasks/:id` · `POST /api/tasks/:id/action`
(`approve | revise | fix_review | retry | cancel | rollback`) · `DELETE /api/tasks/:id`

## Also fixed
`refreshFileTree` was used by the Agents panel but never defined (would throw after an agent applied fixes).
It now exists and also reloads open editor tabs for files that were changed on disk.

## Tests
`cd backend && npm test` → `tests/taskParse.test.js`, `tests/taskPipeline.test.js` (full pipeline with a scripted
AI and a real temp project: gates, bad-edit retry, failed `npm test` → auto-fix → pass, rollback).

## Honest limits
- Quality depends on the model. Free small models can plan badly; use the best provider you have for Task Mode.
- It cannot test the UI in a browser or hit a real database. The Tech Lead summary says what was not verified.
- Run `npm install` in backend/ and frontend/ first, or the test step is skipped (and says so).
