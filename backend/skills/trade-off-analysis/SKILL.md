---
name: trade-off-analysis
description: Compare technical options (library, architecture, DB design) honestly and recommend one, with a short decision record.
triggers: choose, compare, versus, vs, which, should we, library, tradeoff, decision, architecture, adr
---
# Trade-off analysis / decision record

1. State the decision as a question with constraints (team size, free-tier only, 8 GB laptop, deadline, existing stack). Constraints decide more than features do.
2. Collect 2-3 real options (never 5). Include "do nothing / keep what we have". Use `fetch_docs` for current facts (versions, limits, licence) instead of memory.
3. Compare on **only the criteria that matter here**: setup effort, running cost, lock-in, learning curve, failure modes, how reversible it is. A table is fine.
4. Name the **killer risk** of each option in one line.
5. Recommend ONE option and say what would change your mind.
6. If the user decides, save it with `remember` (kind: decision), one sentence including the reason.

Output: Recommendation → why (3 bullets) → what we give up → how to reverse it.
