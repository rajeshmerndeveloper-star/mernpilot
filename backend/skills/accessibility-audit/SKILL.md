---
name: accessibility-audit
description: Audit and fix accessibility (WCAG 2.1 AA) in React/HTML: labels, keyboard, focus, contrast, semantics, ARIA.
triggers: accessibility, a11y, aria, keyboard, screen reader, contrast, focus, label, semantic, wcag
---
# Accessibility (WCAG 2.1 AA)

1. **Semantics first:** `button` for actions, `a` for navigation, headings in order, `nav/main/header`, lists for lists. A clickable `div` is a bug.
2. **Every input has a visible `<label htmlFor>`**; placeholders are not labels. Errors linked with `aria-describedby`, announced with `role="alert"`.
3. **Keyboard:** everything reachable and operable with Tab/Enter/Space/Esc; visible `:focus-visible` ring; logical tab order; modals trap focus and restore it on close.
4. **Images:** meaningful `alt`, decorative `alt=""`. Icon-only buttons need `aria-label`.
5. **Contrast** ≥ 4.5:1 text, 3:1 UI components; don't rely on colour alone.
6. **Motion:** respect `prefers-reduced-motion`.
7. ARIA only when native HTML cannot do it; wrong ARIA is worse than none.
8. Report issues by severity with file:line and the exact fix; fix only what was asked unless the user said "audit and fix".
