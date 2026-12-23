---
name: n8n-workflow-builder
description: Design an n8n automation (trigger → steps → outputs), generate importable workflow JSON, and connect it to MERNPilot.
triggers: n8n, workflow, automation, webhook, zapier, trigger, schedule, notify, integrate, slack, telegram, email
---
# n8n workflow builder

n8n is the user's free, self-hosted automation tool. MERNPilot talks to it in 3 ways: (a) templates imported from the Copilot → Automations drawer, (b) the `n8n_trigger` / `n8n_list` tools, (c) n8n calling `POST /api/n8n/inbound/run` with header `X-MernPilot-Secret`.

1. Clarify the **trigger** (Webhook / Schedule / app event) and the **outcome** (message, row, file, commit). Ask only if missing.
2. Sketch the node chain in text: `Trigger → Transform (Code/Set) → Action → Respond`. Keep it ≤ 6 nodes; split bigger flows.
3. Prefer core nodes (Webhook, Schedule Trigger, HTTP Request, IF, Code, Respond to Webhook). App nodes (Slack, Telegram, Gmail) need credentials the USER creates in n8n — never ask for or write tokens.
4. Calling MERNPilot from n8n: URL `http://host.docker.internal:5000/api/n8n/inbound/run` (n8n in Docker) or `http://localhost:5000/...` (npx n8n); header `X-MernPilot-Secret: {{$env.N8N_WEBHOOK_SECRET}}`; JSON body `{ "projectId": "...", "message": "..." }`. Add `callbackPath` for long tasks (MERNPilot answers 202 and posts the result to that webhook).
5. Writing workflow JSON: `{ name, nodes:[{id,name,type,typeVersion,position,parameters}], connections:{ "Node A":{ main:[[{node:"Node B",type:"main",index:0}]] } }, settings:{executionOrder:"v1"} }`. Save it as `n8n/<name>.workflow.json` in the project with `write_file` so the user can import it (n8n → Workflows → Import from file).
6. Error handling: add an Error Trigger workflow or `continueOnFail`; never loop without a limit; add retries only on idempotent calls.
7. Tell the user: webhook URLs differ — test URL while editing, production URL only when the workflow is ACTIVE.
8. Node versions change between n8n releases; tell the user to open the imported workflow and fix any node n8n flags.
