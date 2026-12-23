---
name: explain-codebase
description: Explain how a feature, flow or the whole project works to a developer who is new to it, grounded in the real files.
triggers: explain, understand, how does, walk me through, onboarding, new to, learn, architecture, flow, overview
---
# Explain the codebase

1. `project_overview`, then follow the ACTUAL path: for a request flow that is route -> middleware -> controller -> model -> response; for a screen it is page -> components -> api client -> endpoint. Read each hop.
2. Explain in plain words first, then name the files. Define project jargon and framework terms the first time you use them (assume a junior developer).
3. Use a short numbered flow ("1. The browser calls POST /api/x (frontend/src/services/api.js) 2. ...") and point at `file:line` for the important parts.
4. End with "where to change things": which file to edit for the 2-3 most likely changes, and the traps (shared helpers, env vars, ordering of middleware).
5. Never describe code you have not read. If a part is unclear, say what you could not determine.
