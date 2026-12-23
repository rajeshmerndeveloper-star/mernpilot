---
name: safe-refactor
description: Refactor, split, rename or clean up code WITHOUT changing behaviour - small verified steps, callers updated, nothing else touched.
triggers: refactor, rename, split, extract, cleanup, clean up, restructure, reorganize, simplify, duplicate, dry
---
# Safe refactor

1. **Pin behaviour first.** Read the code and its callers (`search_code` for every usage, including dynamic imports and string route names). If tests exist, note which cover it.
2. **State the invariant** in your thought: public function names, props, route paths and response shapes that MUST NOT change.
3. **Small steps**, one concern each (extract function, move file, rename). After each step the code must still parse and import correctly: `check_syntax` catches broken relative imports.
4. **Update every caller** you found in step 1. Leave unrelated code, formatting and comments alone: a refactor diff should be easy to review.
5. **No new dependencies, no new patterns** the project does not already use.
6. Verify with `check_syntax` and the existing tests if allowed. Report: what moved where, what you deliberately did NOT touch, and any caller you could not verify.
