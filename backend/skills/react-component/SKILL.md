---
name: react-component
description: Build or change a React page/component/hook in the project's own style - states, API access, forms, accessibility.
triggers: react, component, page, hook, jsx, frontend, ui, form, button, modal, table, screen, state
---
# React component / page

1. Read a similar existing component first and copy its structure, styling approach (CSS files / modules / Tailwind) and naming.
2. **Data:** call the API only through the project's shared client; handle loading, empty, error and success states; cancel/ignore stale requests in effects; no data fetching in render.
3. **State:** keep it as local as possible; derived values are computed, not stored; effect dependency arrays are correct.
4. **Forms:** controlled inputs with visible labels, disabled submit while saving, inline error messages, no double submit.
5. **Accessibility:** buttons are `<button>`, images have alt, interactive elements are keyboard reachable and have visible focus.
6. **Keys & lists:** stable keys (ids, not index) for lists that change.
7. Add the route and navigation entry when it is a page. Verify with `check_syntax` (also catches wrong import paths).
