# MERNPilot Phase 7.1 — fixes

| Problem | Cause | Fix |
|---|---|---|
| Task Mode "FILE output is less than half the size…" | AI re-wrote a big existing file with FILE and cut it | Big files (>3000 chars) must use small EDIT blocks; partial FILE rewrites refused; bigger file context; targeted retry |
| Security / Performance had no fix button | – | **🛠 Apply fix** in each finding card → AI writes fix for that one file → diff → Apply → Undo (`POST /api/ai/fix-finding`, apply via `/ai/multifix/apply`) |
| Task Mode showed nothing | – | **Live panel**: step timeline + AI code streamed line by line (SEARCH red / REPLACE green), polls `/api/tasks/:id/live` |
| "Fix across N files" → "Could not find relevant files" | needed a prior scan | Auto-scan; shows "Looking at these files" with reasons before the AI runs; shows file + WHY per change; friendly message if it can't tell the files |
| Tab suggestions unrelated / closing function early | no context, no bracket check | Prompt has enclosing function, imports, related file signatures; output is bracket-fitted (never closes what the file already closes, never leaves a block open) |
| Explain said it can't see the file | frontend sent only the path | Backend reads the file from disk, adds related files + conventions |

Tests: backend 102 (jest), frontend 21, `npm run eval` 100%. Not tested: real AI provider, real Mongo, Windows, browser click-through of the new panels.
