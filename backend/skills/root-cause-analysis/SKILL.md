---
name: root-cause-analysis
description: Dig to the real cause of recurring or confusing failures (not just the first symptom) using evidence, then propose a fix and a guard.
triggers: root cause, why, recurring, intermittent, flaky, keeps happening, random, sometimes, regression
---
# Root-cause analysis

1. **Symptom vs cause.** Write the symptom exactly (message, status code, who/when). Do not fix yet.
2. **Timeline.** `run_command git log` (Auto) or `search_code` to find what changed near the first occurrence. Regressions usually sit in the latest touched file of that path.
3. **Five whys, with evidence.** Each "why" must cite a line you READ. If you cannot cite, it is a guess: mark it as such.
4. **Intermittent bugs** point to: race conditions (missing await, shared mutable state), time/timezone, unordered results, caches, env differences, resource limits. Check these in that order.
5. **Fix the cause. Add a guard** so it cannot silently return: a test, an assertion, input validation, or a log with context.
6. **Look sideways:** `search_code` for the same pattern elsewhere; list them, do not change them unasked.

Report: symptom → root cause (with file:line) → fix → guard → similar spots.
