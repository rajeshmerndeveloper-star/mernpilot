---
name: review-own-work
description: Strict self-review checklist to run on your own diff before giving the final answer.
triggers: review, check, verify, self-review, before finishing, quality, final
---
# Self-review before you answer

Read your own diff like a hostile reviewer:
1. **Exactly what was asked?** Re-read the user request word by word. Anything missing? Anything extra or unrelated you touched? Undo the extra.
2. **Does it run?** `check_syntax` (and `diagnostics` / tests in Auto). Imports resolve? Exports match how callers import them (default vs named)?
3. **Callers.** `search_code` every function/route/prop you changed. Signature or response-shape changes break callers silently.
4. **Edges.** null/undefined, empty array, duplicate, very long input, wrong type, unauthenticated user, someone else's resource id.
5. **Errors.** async code awaited? errors caught where the project catches them? correct status code?
6. **Security.** no secret in code or logs; user input never reaches a query, shell command or file path unvalidated; auth on new routes.
7. **Consistency.** naming, folder, response helper, validation library as in neighbouring files.
8. **Honesty.** list what you did NOT verify.

Fix what you find, then answer.
