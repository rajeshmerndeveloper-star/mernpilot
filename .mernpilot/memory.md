# Project memory

> Decisions, rules and gotchas for this project. MERNPilot gives them to the AI on every task and chat. Edit freely; commit it with your code.

- [2026-12-19] gotcha: The `password` field in the User model is set to `select: false`, so any query (like login) must explicitly use `.select('+password')` to retrieve the hash for comparison.
- [2026-12-20] gotcha: The User model's `password` field is marked with `select: false`, so any query that needs to verify a password (like login) must explicitly use `.select('+password')` to retrieve it.
