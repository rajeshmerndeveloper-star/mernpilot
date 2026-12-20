// services/n8nTemplates.js — ready-made n8n workflows that talk to MERNPilot. They use only core nodes
// (Webhook, Schedule, HTTP Request, Respond to Webhook, IF, Code) so they import into any recent n8n without extra credentials.
// MERNPilot's address as seen FROM n8n: http://host.docker.internal:5000 when n8n runs in Docker on the same PC.
const node = (name, type, typeVersion, position, parameters) => ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, type, typeVersion, position, parameters })
const link = (from, to) => ({ [from]: { main: [[{ node: to, type: 'main', index: 0 }]] } })
const mp = () => process.env.N8N_MERNPILOT_URL || 'http://host.docker.internal:5000'
const secretHeader = { sendHeaders: true, headerParameters: { parameters: [{ name: 'X-MernPilot-Secret', value: '={{ $env.N8N_WEBHOOK_SECRET }}' }] } }

const TEMPLATES = [
  {
    id: 'ask-copilot', title: 'Ask the Copilot from anywhere (webhook)',
    about: 'POST {projectId, message} to this webhook → MERNPilot Copilot runs in Review mode → n8n returns the answer and the list of staged files. Connect Slack/Telegram/email after the last node.',
    build: () => ({ name: 'MERNPilot · Ask Copilot', settings: { executionOrder: 'v1' },
      nodes: [
        node('Webhook', 'n8n-nodes-base.webhook', 2, [0, 0], { httpMethod: 'POST', path: 'mernpilot-ask', responseMode: 'lastNode' }),
        node('Run Copilot', 'n8n-nodes-base.httpRequest', 4.2, [260, 0], { method: 'POST', url: `${mp()}/api/n8n/inbound/run`, ...secretHeader, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ projectId: $json.body.projectId, message: $json.body.message }) }}', options: { timeout: 600000 } }),
      ], connections: link('Webhook', 'Run Copilot') }),
  },
  {
    id: 'daily-health-check', title: 'Daily project health check (schedule)',
    about: 'Every weekday 9 AM asks the Copilot to review the project for risky TODOs, missing tests and security smells. Edit projectId inside the Set-up node. Result is available in n8n executions; add a Slack/Email node to be notified.',
    build: () => ({ name: 'MERNPilot · Daily health check', settings: { executionOrder: 'v1' },
      nodes: [
        node('Every weekday 9 AM', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 0], { rule: { interval: [{ field: 'cronExpression', expression: '0 9 * * 1-5' }] } }),
        node('Run Copilot', 'n8n-nodes-base.httpRequest', 4.2, [260, 0], { method: 'POST', url: `${mp()}/api/n8n/inbound/run`, ...secretHeader, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ projectId: "PUT-YOUR-PROJECT-ID-HERE", message: "Review this project: list the 5 riskiest problems (security, missing error handling, untested core logic). Do not change any file." }) }}', options: { timeout: 600000 } }),
      ], connections: link('Every weekday 9 AM', 'Run Copilot') }),
  },
  {
    id: 'github-pr-review', title: 'Review a GitHub pull request (webhook)',
    about: 'Point a GitHub "pull_request" webhook here. The Copilot is asked to review the changed files named in the payload (Review mode: nothing is written).',
    build: () => ({ name: 'MERNPilot · PR review', settings: { executionOrder: 'v1' },
      nodes: [
        node('GitHub PR', 'n8n-nodes-base.webhook', 2, [0, 0], { httpMethod: 'POST', path: 'mernpilot-pr', responseMode: 'onReceived' }),
        node('Build request', 'n8n-nodes-base.code', 2, [260, 0], { jsCode: "const pr = $input.first().json.body.pull_request || {};\nreturn [{ json: { projectId: 'PUT-YOUR-PROJECT-ID-HERE', message: `Review pull request #${pr.number}: \"${pr.title}\". Branch ${pr.head?.ref}. Look for bugs, missing validation, security problems. Do not change any file.` } }];" }),
        node('Run Copilot', 'n8n-nodes-base.httpRequest', 4.2, [520, 0], { method: 'POST', url: `${mp()}/api/n8n/inbound/run`, ...secretHeader, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}', options: { timeout: 600000 } }),
      ], connections: { ...link('GitHub PR', 'Build request'), ...link('Build request', 'Run Copilot') } }),
  },
  {
    id: 'run-notifier', title: 'Get notified when a Copilot run finishes',
    about: 'MERNPilot sends every finished run to this webhook (set N8N_EVENTS_PATH=mernpilot-events). The Code node formats a one-line message; connect Telegram/Slack/Email after it.',
    build: () => ({ name: 'MERNPilot · Run notifier', settings: { executionOrder: 'v1' },
      nodes: [
        node('Copilot event', 'n8n-nodes-base.webhook', 2, [0, 0], { httpMethod: 'POST', path: 'mernpilot-events', responseMode: 'onReceived' }),
        node('Format message', 'n8n-nodes-base.code', 2, [260, 0], { jsCode: "const e = $input.first().json.body || {};\nreturn [{ json: { text: `✅ Copilot (${e.project}): ${e.files?.length || 0} file(s) ${e.mode === 'auto' ? 'changed' : 'staged'}. ${String(e.answer || '').slice(0, 200)}` } }];" }),
      ], connections: link('Copilot event', 'Format message') }),
  },
]
const list = () => TEMPLATES.map(({ id, title, about }) => ({ id, title, about }))
const build = (id) => TEMPLATES.find(t => t.id === id)?.build() || null
module.exports = { list, build, TEMPLATES }
