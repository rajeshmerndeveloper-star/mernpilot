---
name: tdd-loop
description: Test-first loop for features and bug fixes: write a failing test, make it pass, refactor, keep all tests green.
triggers: tdd, test first, red green, failing test, regression test, bug fix with test
---
# TDD loop

1. Find the test runner and an existing test to copy its style (`package.json` scripts, `tests/` or `*.test.js`).
2. **Red:** write the smallest test that expresses the required behaviour (or reproduces the bug). In Auto mode run it and confirm it FAILS for the right reason. In Review mode say it was not run.
3. **Green:** write the simplest code that passes. No extra features.
4. **Refactor:** clean up only with tests green. Re-run the whole suite.
5. For bugs: the new test must fail before the fix and pass after — that is your proof.
6. Test behaviour, not implementation; one assertion idea per test; names say what and when ("returns 404 when order belongs to another user").
7. Cover: happy path, one invalid input, one boundary, one permission case.
8. No network or real DB in unit tests; mock at the boundary only.
Report which tests you added and the run result you actually saw.
