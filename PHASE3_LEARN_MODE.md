# Phase 3 — Learn mode (understand a new codebase and domain fast)

Open a project → **🎓 Learn** tab. Four tools. All facts come from the scan (static analysis);
the AI only narrates them and is told to say "unclear from the code" instead of guessing.

| Tab | What it gives you |
|---|---|
| 🗺️ Briefing | Stack, counts, run scripts, **read-in-this-order list** (clickable), data models, every endpoint with its REAL mounted path (`/api/auth` + `/login`) and which frontend files call it. Button generates a written new-joiner briefing: what the app does, main flows, models in business words, how to run, and 5–8 questions to ask your team on day one. Cached per project |
| 💡 Explain | Pick a file (the open editor file is pre-selected) or paste a snippet. Levels: **Simple** (analogy, no jargon), **Standard**, **Deep** (edge cases, security, what to check before changing). Includes "Words you need to know" and "Ask your team" |
| 🔀 Trace a flow | Ask "what happens when a user logs in?" or "POST /api/orders". Shows the real chain **UI file → route → middleware → controller → model**, then a step-by-step narrative with data/validation, failure paths and a pre-change checklist |
| 🎓 Quiz me | 6 multiple-choice questions grounded in your code (optionally on a topic). Options are shuffled, each answer explains why and names the file |

## API
`GET /api/learn/facts/:projectId` (no AI) · `GET|POST /api/learn/briefing` · `POST /api/learn/explain|trace|quiz`

## Other changes
- Shared `components/common/Md.jsx` (safe markdown) used by Task Mode and Learn.
- Fixed a wrong existing test: duplicate-email registration returns **409** (correct); the test expected 400.
- Learn ignores the scanner's false "routes" found in React files (`axios.post('/x')` looked like a server route).

## Honest limits
- Static analysis finds routes/imports written in normal Express/Mongoose style. Dynamic route registration, TypeScript path aliases
  and monorepo tricks may not be traced; the tab shows what it found and nothing more.
- The AI can still misjudge the business purpose. The briefing says so; confirm with your team.
- Office Mode applies here too (your code stays local when it is ON).
