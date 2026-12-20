# Phase 5 — Terminal & Agent panel redesign

## Terminal (JS only, no native PTY)
- Tabs (max 6), status dot per tab, confirm on closing a running tab; pending commands from AI Doctor run in an idle tab or a new one.
- Run menu: reads package.json from root / backend / frontend / client …, lists scripts (dev, start, build, test first), offers `npm install` when node_modules is missing. A server tab already running is only brought to front.
- Command tracking: each line gets a hidden marker; server strips it and reports exit code + cwd. Lines that cannot be tracked (trailing `&`, heredoc, unbalanced quotes…) run untracked.
- Pure-JS line editor: cursor keys, Home/End, word jumps, Ctrl+U/K/W/A/E, history, multi-line paste confirm, stdin mode for running programs.
- Localhost URL chips, search (Ctrl+F), copy all, clear, restart, Stop (interrupt + fresh shell), font size and dock height remembered, "Ask AI to fix" on detected errors.
- Limits: no real PTY, so full-screen TUIs (vim, htop, arrow-key installers) do not work. Windows `cmd` marker is untested.

## Agents
- `POST /api/ai/agent/stream` (SSE): plan → agent_start / agent_done / retry → result.
- The agent never writes files by itself any more (old intent-based auto-apply removed). Result has `changes[]` with unified diffs.
- `POST /api/ai/agent/apply` writes only chosen files, snapshotting existing files first. `.env*`, node_modules, .git and path escapes are blocked (same guard as Task Mode).
- `POST /api/ai/agent/rollback` restores snapshots and deletes files the apply created. (Old `.agent_backup` rollback never worked.)
- UI: live pipeline stepper, collapsible per-agent results, diff review with per-file checkboxes, Apply selected, Undo, Changes tab, collapsible metrics, live-URL tester, quick actions.
- Old regex markdown + dangerouslySetInnerHTML (XSS) replaced by the escaping `common/Md`; verified in a browser with a script-tag payload.
- Shared `common/Diff` is used by Task Mode and Agents.

## Tests
- backend `npx jest`: 54 tests (marker filter + real bash, scripts scan, preview/apply/rollback, SSE endpoint)
- frontend `npm test`: 13 tests (line editor on real xterm emulation, SSE parser)
