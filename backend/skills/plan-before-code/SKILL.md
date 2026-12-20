---
name: plan-before-code
description: Break a big or vague request into a small verified plan before touching code: assumptions, steps, risks, how to verify.
triggers: plan, design, build, implement, feature, add, new, architecture, how should, approach, complex
---
# Plan before code

1. **Restate the goal in one sentence** and the *done* condition ("done = POST /orders returns 201 and the row exists"). If the done condition is unclear and the code cannot answer it, `ask_user` once.
2. **Find what exists.** `project_overview`, then `search_code` for the nearest similar feature. The best plan copies the pattern the project already uses.
3. **List assumptions** (max 3). Anything that would change the design if wrong goes into your final answer.
4. **Pick the smallest design that meets the done condition.** Write the 2 options you considered in `<thought>` and why you rejected one. Prefer: reuse > extend > new file > new dependency.
5. **Slice vertically.** Order the steps so that after each one the app still starts: data model → service logic → route → client call → UI. Put it in the `todo` list (3-7 items).
6. **Risks.** What existing behaviour could this break? Which callers import what you will change? (`search_code` for the function name.)
7. **Verification plan first.** Decide now how you will prove it works (test, curl example, render check) and write it as the last todo item.
8. Only then start editing. After each step update the todo list.

Report: the plan you followed (3 lines), deviations, what is verified vs assumed.
