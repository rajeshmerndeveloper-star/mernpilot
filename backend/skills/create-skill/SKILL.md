---
name: create-skill
description: Turn a repeated workflow into a reusable project skill (SKILL.md) that the agent can load later.
triggers: skill, skills, workflow, playbook, template, repeatable, create skill, new skill
---
# Create a skill

A skill is a checklist the agent loads when a similar job comes up. Write it for a smart colleague who has not seen this project.
1. **Name:** lowercase-with-dashes (`add-pagination`). **Description:** one sentence on WHEN to use it. **Triggers:** 4-8 words people say when they need it.
2. **Body (15-40 lines):** numbered steps, what to read first, what must not change, how to verify, what to report. Mention this project's real paths and helpers.
3. Do not paste code that will go stale; describe the pattern and name the file to copy from.
4. Save it with the skills panel (it lands in `.mernpilot/skills/<name>/SKILL.md`, committed with the code so the whole team gets it).
