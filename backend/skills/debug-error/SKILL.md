---
name: debug-error
description: Find and fix the ROOT CAUSE of an error, crash, failing test or "it does not work" report in a MERN project.
triggers: error, bug, crash, fix, failing, broken, exception, stack trace, undefined, cannot, 500, not working
---
# Debug an error

1. **Reproduce in your head.** Quote the exact error text and the file:line from the stack trace. If the user gave no error, ask for it only if you cannot find the failing path in the code.
2. **Locate.** `search_code` the error message / function name, then `read_file` the failing function AND the code that calls it. Follow the data one hop upstream: who passes the bad value?
3. **List 2-3 hypotheses**, most likely first, and use the code to eliminate them. Do not edit until one hypothesis is confirmed by something you READ (not guessed).
4. **Fix the cause, not the symptom.** No blanket try/catch that hides the error, no `?.` sprinkled to silence a crash unless the value is legitimately optional.
5. **Check the neighbours.** `search_code` for the same pattern elsewhere; mention (do not silently change) other places with the same bug.
6. **Verify.** `check_syntax`; run the project's tests if the mode allows; say how the user can reproduce the fix.
7. **Report:** root cause in one sentence, the change, how you verified it, anything left uncertain.

Common MERN causes: missing `await`; `req.body` undefined (no `express.json()`); wrong import path or default vs named export; Mongoose `ObjectId` vs string compare; CORS; env var missing; port already in use; React state updated on stale value; missing dependency array.
