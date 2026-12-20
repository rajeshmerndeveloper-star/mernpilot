---
name: performance-tuning
description: Find and fix real performance problems (slow API, slow queries, heavy React renders, big bundles) using measurement first.
triggers: performance, slow, optimize, speed, latency, memory, lag, bundle, rerender, n+1, cache
---
# Performance tuning

1. **Measure before changing.** Get a number: request time, query `explain`, render count, bundle size. If you cannot measure (Review mode), reason from the code and say it is unmeasured.
2. **Backend order of suspects:** N+1 queries → missing index → unbounded result sets (no limit) → sync/CPU work in the request (JSON parse of huge bodies, bcrypt in loops, regex) → repeated identical calls (add a small TTL cache) → sequential awaits that could be `Promise.all`.
3. **Mongo:** `.lean()`, `.select()`, compound indexes, aggregate instead of loading everything into Node.
4. **React:** find unnecessary re-renders (state too high, new object/array props each render, missing keys); `useMemo/useCallback/memo` only where measured; virtualise lists > 200 rows; lazy-load heavy routes (`React.lazy`); debounce inputs.
5. **Network:** pagination, compression, caching headers, avoid refetching on every keystroke.
6. Change ONE thing at a time, re-measure, keep it only if it helps.
7. Do not trade correctness or readability for micro-gains.

Report: before → after numbers (or "unmeasured"), what changed, trade-offs.
