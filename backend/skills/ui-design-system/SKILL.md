---
name: ui-design-system
description: Design polished, consistent UI: spacing scale, type scale, colour roles, states and hierarchy, using CSS variables so it matches the project.
triggers: design, ui, ux, layout, style, css, theme, look, polish, beautiful, spacing, color, typography, redesign
---
# UI design system (apply to any React/CSS project)

1. **Read first:** existing CSS variables, fonts, components. Extend the project's look; do not restyle it unasked.
2. **Spacing scale (4/8 px):** 4, 8, 12, 16, 24, 32, 48. Inside a group less space than between groups (proximity). Use `gap` in flex/grid.
3. **Type scale:** 12/14/16/20/24/32 with line-height 1.4-1.6 body, 1.2 headings. Max 2 font families, 3 weights. Line length 45-75 characters.
4. **Colour roles, not hex soup:** `--bg`, `--surface`, `--border`, `--text`, `--text-muted`, `--accent`, `--danger`, `--success`. 60-30-10 (neutral/surface/accent). Text contrast ≥ 4.5:1 (large text 3:1). Never colour as the only signal.
5. **Hierarchy:** one primary action per view; secondary = outline; tertiary = text. Size, weight and contrast show importance — not more colours.
6. **Depth:** borders first, soft shadows second; same radius everywhere (e.g. 8px).
7. **States for every interactive element:** hover, focus-visible (clear ring), active, disabled, loading, error. Touch targets ≥ 40px.
8. **Copy:** buttons start with a verb ("Save changes"), errors say what to do next.
9. Avoid generic AI look: no random gradients, glassmorphism everywhere, emoji as icons in production UI, centred-everything cards.
10. Verify by reading the CSS for overflow, fixed widths and missing states; say that you could not view it rendered.
