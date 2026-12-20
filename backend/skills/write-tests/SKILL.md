---
name: write-tests
description: Write focused, deterministic automated tests (Jest/Vitest) for a controller, service or component, mocking the database and network.
triggers: test, tests, testing, jest, vitest, coverage, unit test, spec, tdd
---
# Write tests

1. `read_file` the code under test and one existing test file; reuse the same runner, folder, naming and mocking style. No test setup yet? Use the lightest option (Jest for Node, Vitest for Vite) and add an `npm test` script.
2. Cover per exported function: success path, validation failure, "not found", unauthorized/forbidden, and one edge case (empty list, bad id).
3. **Mock** Mongoose models, `fetch`/axios, time and randomness. Tests must not need a real database, network or `.env`.
4. One behaviour per test, names that read as sentences (`returns 404 when the post does not exist`). Arrange / Act / Assert.
5. Do not change production code to make tests pass, unless you found a real bug: then stop, report it, and fix only if the user agrees.
6. Verify: `check_syntax`; run the tests when the mode allows and show the result. If you could not run them, say so plainly.
