// services/nlpParser.js
// Converts plain-English developer instruction → structured task object
// Target KPIs: <5s response, 90%+ accuracy via fast-path + AI fallback

const { completeWithFallback } = require('./gemini')

// ── Agent pipeline definitions ────────────────────────────────────────────────
const PIPELINE = {
  generate: ['nlp', 'dev', 'review', 'test'],
  edit:     ['nlp', 'dev', 'review'],
  review:   ['review'],
  test:     ['test'],
  debug:    ['dev', 'test'],
  git:      ['devops'],
  explain:  ['nlp'],
  chat:     ['nlp'],
  optimize: ['review', 'dev'],
  document: ['nlp', 'dev'],
}

// ── Fast-path keyword map (no API call = instant response) ───────────────────
const KEYWORD_MAP = [
  { intent: 'generate', words: ['create','generate','scaffold','build','add feature','new component','new route','new model','new page','implement'] },
  { intent: 'edit',     words: ['edit','update','change','refactor','rename','modify','rewrite','replace','move'] },
  { intent: 'review',   words: ['review','check','audit','security','vulnerability','inspect'] },
  { intent: 'optimize', words: ['optimize','performance','faster','slow','speed up','improve','memory leak','cache'] },
  { intent: 'debug',    words: ['error','bug','fix','crash','broken','not working','fails','exception','undefined','null','traceback'] },
  { intent: 'test',     words: ['test','spec','jest','unit test','write tests','run tests','coverage','mocha'] },
  { intent: 'git',      words: ['git','commit','push','pull','branch','merge','stash','rebase','clone','status'] },
  { intent: 'document', words: ['document','jsdoc','readme','comment','docs','api reference','explain code'] },
  { intent: 'explain',  words: ['explain','what does','how does','tell me','what is','why does','walk me through'] },
]

const fastPath = (msg) => {
  const lower = msg.toLowerCase()
  for (const { intent, words } of KEYWORD_MAP) {
    if (words.some(w => lower.includes(w))) return intent
  }
  return null
}

// ── AI-powered parse (used when fast-path misses) ────────────────────────────
const parseWithAI = async (message) => {
  const prompt = `You are a task router for MERNPilot AI — an AI-powered MERN developer workspace.

Developer typed: """${message}"""

Return ONLY a raw JSON object (no markdown, no explanation):
{
  "intent": "<generate|edit|review|optimize|test|debug|git|document|explain|chat>",
  "target": "<file, feature, route, or component name — or null>",
  "action": "<short verb phrase: what to do>",
  "priority": "<high|medium|low>",
  "estimatedComplexity": "<simple|medium|complex>"
}

Intent guide:
- generate: create new files/features from scratch
- edit: modify existing code
- review: check quality/security — no code changes  
- optimize: improve speed/performance
- test: write or run tests
- debug: fix a described error/bug
- git: any git operation
- document: generate docs/comments
- explain: answer a question about code
- chat: general conversation`

  const raw = await completeWithFallback({
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 200,
    temperature: 0.1,
  })
  return JSON.parse(raw.replace(/```json|```/gi, '').trim())
}

// ── Main export ───────────────────────────────────────────────────────────────
const parse = async (message) => {
  const startTime = Date.now()
  let intent, target = null, action = message.slice(0, 120)
  let priority = 'medium', complexity = 'medium'

  // Try fast path first (0ms overhead)
  intent = fastPath(message)

  if (!intent) {
    try {
      const ai = await parseWithAI(message)
      intent     = ai.intent || 'chat'
      target     = ai.target || null
      action     = ai.action || message.slice(0, 120)
      priority   = ai.priority || 'medium'
      complexity = ai.estimatedComplexity || 'medium'
    } catch {
      intent = 'chat'
    }
  }

  const agents = PIPELINE[intent] || ['nlp']
  const parseTime = Date.now() - startTime

  return {
    intent, agents, target, action, priority, complexity,
    context: message, raw: message,
    meta: { parseTime, usedFastPath: !!fastPath(message) }
  }
}

module.exports = { parse, fastPath, PIPELINE }
