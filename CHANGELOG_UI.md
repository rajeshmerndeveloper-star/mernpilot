# UI redesign

## Setup (new frontend packages)
```bash
cd frontend
npm install
npm run dev
```
The backend setup and `.env` are unchanged.

## Design
- New colour system with dark and light themes (amber = your action, cyan = the agent working).
- Left navigation grouped into Build, Check, Ship and Explore, replacing the top tab bar and dropdowns.
- Line icons (lucide-react) instead of emojis, across the UI, server messages and Markdown guides.
- Fonts are bundled with the app, so they work offline and in Office Mode.
- Login, register, dashboard and file tree rebuilt.

## New
- Home screen: type a task and it goes straight to the Copilot.
- Command palette: Ctrl+K or Ctrl+P for screens, files and actions.
- Status bar: branch, changed files, current file.
- Dashboard: filter, sort and pin projects.
- Copilot: copy an answer, export the conversation as Markdown.
- A crash in one screen now shows "Try again" instead of a blank app.
- The last screen you used is remembered per project.

## Fixed
- Git badges in the file tree never appeared (absolute and relative paths were compared).
- Open editor tabs carried over from one project to another.
- The Copilot conversation was lost when you switched screens.
- The AI provider status / Office Mode control was never shown in the workspace.

## Changed behaviour
- Team reports now write `[pass]` / `[fail]` instead of tick and cross emojis.

## Not changed
- `docs/MERNPilot-Presentation.*` still show the old UI.
