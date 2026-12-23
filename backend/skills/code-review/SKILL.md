---
name: code-review
description: Review code or a change like a senior engineer - correctness, security, performance, readability - with severity and exact fixes.
triggers: review, reviewer, audit, pr, pull request, feedback, quality, critique, check my code
---
# Code review

1. Read what is under review in full, plus the code it calls and is called by (at least one hop). Never review from the file name.
2. Look for, in this order: **bugs** (wrong logic, missing await, unhandled rejection, off-by-one, null/undefined), **security** (auth, ownership, injection, secrets), **data integrity** (validation, race conditions, missing indexes/uniqueness), **performance** (N+1 queries, unbounded lists, re-renders), **readability** (naming, dead code, duplication).
3. Only report problems you can point to: `file:line`, what goes wrong, a concrete fix. No generic advice, no style nitpicks the linter would catch.
4. Format: `[CRITICAL|HIGH|MEDIUM|LOW] file:line - problem -> fix`, highest severity first, then a 2-3 line summary and what is done well.
5. Review only; do not edit files unless the user asks you to apply the fixes.
