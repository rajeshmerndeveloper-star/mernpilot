---
name: git-commit-hygiene
description: Make clean, reviewable git commits and branches for the work you did.
triggers: git, commit, branch, pull request, pr, changelog, push
---
# Git hygiene

1. `run_command git status` and `git diff` first; commit only files YOU changed for this task.
2. Branch name `mernpilot/<topic>`; never commit straight to main/master.
3. One logical change per commit. Message: imperative, ≤ 72 chars ("Add pagination to orders list"), optional body explaining WHY.
4. Never commit `.env`, keys, build output or lockfile noise unrelated to the task.
5. Use the `git_commit` tool (Auto mode) only when the user asked for a commit. Do not push.
6. After committing report: branch, message, files. Suggest the PR description (what, why, how tested).
