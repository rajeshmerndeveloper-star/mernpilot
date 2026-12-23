# Phase 6 — Fixes, Project Brain, Cursor-style editor AI

## Fixed
- `/api/ai/explain-snippet` route not found; Learning Mode (auto re-scan, debounce); Data Flow Viewer (routes/trace/explain/live endpoints)
- Mongo tab reads the project's own DB from its .env (masked, read-only by default; settings to switch/allow edit)
- 17 more frontend->backend calls that had no route (AI Doctor, Docs, Multi-fix, chat propose-edit, logout) + `tests/apiContract.test.js` so this can't drift again
- Doctor apply/undo path-safety + FileVersion history; Task Mode checkbox layout; Monaco bundled locally (no CDN, lazy-loaded)

## New
- Project brain: detected conventions + context picker + @mentions used by chat, Task Mode, Ctrl+K
- Editor AI: Ctrl+K inline edit (diff, syntax check, auto-repair), Tab autocomplete
- "What to type": suggestions from `/api/ai/suggest/:projectId` and Task refine (`/api/ai/refine-task`)
- Task verify: syntax + tests + Vite build

## Dependencies
Applied `npm audit fix` (non-force). Remaining advisories need major bumps: protobufjs (via @xenova/transformers), sharp, dompurify (via monaco), react-router. Not forced to avoid breaking changes.

## Not verified
Real AI provider calls, Tab ghost text in a real browser, terminal tabs/Run menu, real Mongo connection, Windows.
