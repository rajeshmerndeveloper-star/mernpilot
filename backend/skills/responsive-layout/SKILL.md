---
name: responsive-layout
description: Make layouts work from 360px phones to wide desktops using flex/grid, fluid sizes and sensible breakpoints.
triggers: responsive, mobile, layout, grid, flex, breakpoint, media query, tablet, overflow, viewport
---
# Responsive layout

1. Mobile-first CSS: base styles for 360px, then `@media (min-width: 640px / 900px / 1200px)`.
2. Layout with **grid/flex + gap**, `minmax(0, 1fr)` and `flex-wrap`; avoid fixed pixel widths and `height: 100vh` without `dvh` fallback.
3. Fluid type/space with `clamp()`. Images `max-width: 100%; height: auto`.
4. Tables → horizontal scroll wrapper or stacked cards on small screens. Sidebars → collapse to a drawer.
5. No horizontal page scroll at 360px; long words/URLs `overflow-wrap: anywhere`.
6. Tap targets ≥ 40px; hover-only actions need a tap alternative.
7. Test by reading breakpoints for each component you touched and list widths you checked (360, 768, 1280).
