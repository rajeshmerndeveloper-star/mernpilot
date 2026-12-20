# Phase 4 — Junior mode + Team sharing

## How sharing works (no server needed)
MERNPilot runs on your machine, so teams share through **git**. Everything lives in the project:
```
.mernpilot/playbook.md            team standards
.mernpilot/reports/<date>-<task>.md   task reports + lead verdicts
```
Commit and push them like code. Your teammates `git pull` and see the same playbook and reports.

## 1. Team playbook  (👥 Team → Playbook)
Write short rules, or press **✨ Draft from my code** (the AI reads real route/controller/model/component samples and marks each rule
`(observed)` or `(suggested)`). Edit, Save. From then on every task uses it:
- **Architect** plans within the rules · **Developer** writes code that follows them · **Reviewer** lists violations as issues.

## 2. Junior mode  (tick 🎓 in Task Mode before Start)
- Reviewer adds a **Change walkthrough**: per file what changed, why, and one concept to understand.
- A **3-question comprehension check on the junior's own diff** appears at the diff gate.
  **"Approve & apply" stays disabled until 2/3 are right** (enforced on the server, not only in the UI).
  Wrong answers show the explanation; retry as often as needed.
- The check score and attempts go into the report.

## 3. Reports and lead review
- In Task Mode: **⬇ Report (.md)** downloads; **💾 Save for lead review** writes `.mernpilot/reports/…md`
  (task, analysis, plan, full diff, AI review, test results, check score, summary).
- Lead: pull → **👥 Team → Reports** → read → **Approved / Changes requested / Rejected** + comment.
  The verdict is appended to the same file; commit it and the junior sees it.

## API
`GET|PUT /api/team/playbook` · `POST /api/team/playbook/draft` · `GET /api/team/reports/:projectId[/:name]` · `POST /api/team/reports/review`
`GET /api/tasks/:id/report` · `POST /api/tasks/:id/report/save` · task action `check` (body `answers`)

## Tests
41 backend tests pass (`cd backend && npm test`). New: playbook IO, report save/list/review/path-traversal,
report content, and a full Junior-mode pipeline run (playbook reaches Architect+Developer+Reviewer, approve blocked until the
check passes, nothing written to disk before approval).

## Honest limits
- The comprehension check is a speed bump, not proof of understanding: a junior can guess. It makes them read the diff; the lead review is the real gate.
- The AI enforcing the playbook is advisory. It can miss a violation; `npm test` and the lead still matter.
- Reports contain code diffs. Commit them only to repos where that is allowed. Office Mode keeps the AI private, not the git repo.
- No accounts/permissions between teammates: anyone with the repo can edit the playbook and reports (that is git's normal trust model).

## Not in this phase
Tauri 2 desktop shell, real PTY terminal, Bun, observability. These need a desktop/Rust toolchain I cannot run or test here,
so I did not ship them unverified. Terminal/Agent-panel redesign is also still open.
