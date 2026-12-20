// services/gemini.js — AI facade (Phase 1)
// All provider logic now lives in ./providers.js (live model discovery, priority + fallback,
// cooldowns, timeouts, Office Mode). This file keeps the same exports so no caller changes.

const providers = require('./providers')

const raceProviders = async (messages, maxTokens = 2048, temperature = 0.7, quality) =>
  (await providers.complete({ messages, maxTokens, temperature, quality })).text

// "Collaborate" used to fire every provider and merge. Now: one strong model, deterministic.
const collaborateProviders = (messages, maxTokens = 2048, temperature = 0.7) =>
  raceProviders(messages, maxTokens, temperature, 'smart')

// timeoutMs / maxTries let callers (e.g. git commit-message suggestions) fail fast instead of waiting on a dead network.
const completeWithFallback = async ({ messages, maxTokens = 2048, temperature = 0.7, quality, prefer, timeoutMs, maxTries }) =>
  (await providers.complete({ messages, maxTokens, temperature, quality, prefer, timeoutMs, maxTries })).text

const streamComplete = (opts) => providers.stream(opts)

const findRelevantFiles = (q, scan) => {
  if (!scan?.files) return []
  const ql = q.toLowerCase()
  return scan.files.map(f => {
    let s = 0
    const n = (f.name || '').toLowerCase().replace(/\.(js|jsx|ts|tsx|cs|py)$/, '')
    if (ql.includes(n)) s += 10
    const tw = { route: ['route', 'api', 'endpoint'], controller: ['controller', 'handler'], model: ['model', 'schema', 'mongo'], component: ['component', 'react', 'page'], middleware: ['middleware', 'auth', 'jwt'] }
    for (const [t, ws] of Object.entries(tw)) if (f.type === t && ws.some(w => ql.includes(w))) s += 5
    f.functions?.forEach(fn => { if (ql.includes(fn.toLowerCase())) s += 8 })
    f.routes?.forEach(r => { if (r.path && ql.includes(r.path.toLowerCase())) s += 8 })
    return { ...f, score: s }
  }).filter(f => f.score > 0).sort((a, b) => b.score - a.score).slice(0, 5)
}

const buildSystemPrompt = (ctx) => {
  let p = `You are MERNPilot AI — expert full-stack developer (MERN, .NET, Python, Java). Reference actual files. Format code in markdown.
Ground every answer in the files shown below. If you need a file that is not shown, say exactly which file the user should open or @mention instead of guessing its contents. When you write code, follow the project conventions listed below.`
  if (!ctx) return p
  p += `\n\n## Project: ${ctx.projectName || 'Unknown'}`
  if (ctx.summary) p += `\nFiles:${ctx.summary.totalFiles || 0} Routes:${ctx.summary.routes || 0} Models:${ctx.summary.models || 0}`
  if (ctx.conventions?.length) p += `\n\n## Project conventions (detected from the code)\n${ctx.conventions.map(l => `- ${l}`).join('\n')}`
  if (ctx.memory) p += ctx.memory
  if (ctx.currentFile) p += `\n\n## Open: ${ctx.currentFile.path}\n\`\`\`\n${(ctx.currentFile.content || '').slice(0, 4000)}\n\`\`\``
  if (ctx.relevantFiles?.length) {
    p += '\n\n## Relevant Files'
    ctx.relevantFiles.forEach(f => {
      p += `\n\n**${f.name}** (${f.type})`
      if (f.routes?.length) p += `\nRoutes: ${f.routes.map(r => `${r.method} ${r.path}`).join(', ')}`
      if (f.functions?.length) p += `\nFunctions: ${f.functions.join(', ')}`
      if (f.why) p += `\n(${f.why})`
      if (f.content) p += `\n\`\`\`\n${f.content.slice(0, 3500)}\n\`\`\``
    })
  }
  return p
}

const buildChatMessages = ({ message, history = [], projectContext, scanResult, currentFile }) => {
  const fs = require('fs')
  // Project brain: files picked by request words, @mentions, the open file's neighbours and the import graph + real conventions.
  let enriched = null, conventions = [], memory = ''
  try { if (projectContext?.projectPath) memory = require('./projectMemory').block(projectContext.projectPath, message) } catch {}
  try {
    if (scanResult?.files?.length && projectContext?.projectPath) {
      const brain = require('./brain'), learn = require('./learn'), nodePath = require('path')
      const idx = learn.indexScan(scanResult, projectContext.projectPath)
      const mentions = message.match(/@[\w./\\-]+/g) || []
      const picked = brain.contextFor({ idx, query: message.replace(/@[\w./\\-]+/g, ' '), focusAbs: currentFile?.path, mentions, maxFiles: 6, budget: 14000, perFile: 3500 })
        .filter(f => !currentFile?.path || nodePath.resolve(f.abs) !== nodePath.resolve(currentFile.path))
      enriched = picked.map(f => { const sf = idx.byAbs.get(f.abs) || {}; return { name: nodePath.basename(f.abs), path: f.abs, type: sf.type, routes: sf.routes, functions: sf.functions, content: f.content, why: f.why } })
      conventions = brain.conventions(idx).slice(0, 10)
    }
  } catch { enriched = null }
  if (!enriched) {
    enriched = findRelevantFiles(message, scanResult).filter(f => f.path !== currentFile?.path).slice(0, 3).map(f => {
      let content = ''
      try { content = fs.readFileSync(f.path, 'utf-8').slice(0, 2000) } catch {}
      return { ...f, content }
    })
  }
  return {
    messages: [
      { role: 'system', content: buildSystemPrompt({ ...projectContext, currentFile, relevantFiles: enriched, conventions, memory }) },
      ...(history || []).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      { role: 'user', content: message },
    ],
    relevantFiles: enriched.map(f => ({ name: f.name, path: f.path, type: f.type }))
  }
}

const chat = async (opts) => {
  const { messages, relevantFiles } = buildChatMessages(opts)
  const response = await raceProviders(messages, 2048, 0.7)
  return { response, relevantFiles }
}

const streamChat = async function* (opts) {
  const { messages, relevantFiles } = buildChatMessages(opts)
  for await (const chunk of streamComplete({ messages, maxTokens: 2048, temperature: 0.7 })) {
    if (chunk.type === 'delta') yield { type: 'delta', text: chunk.text }
    else if (chunk.type === 'done') yield { type: 'done', relevantFiles }
  }
}

const explainFile = async ({ filePath, fileContent, projectContext, related = '', conventions = '' }) => {
  const name = require('path').basename(filePath)
  const body = String(fileContent || '')
  if (!body.trim()) throw new Error(`Could not read ${name}. Save the file or open it again, then retry.`)
  return raceProviders([
    { role: 'system', content: `${buildSystemPrompt(projectContext)}\nYou are explaining ONE file to a developer who is new to this codebase. Use ONLY the file text below (and the related files if shown). Never say you cannot see the file: it is included.` },
    { role: 'user', content: `Explain **${name}**${body.length > 14000 ? ' (first 14000 characters shown)' : ''}:\n\`\`\`\n${body.slice(0, 14000)}\n\`\`\`\n${conventions ? `\nPROJECT CONVENTIONS:\n${conventions}\n` : ''}${related ? `\nRELATED FILES (for the Connections part):\n${related}\n` : ''}\nAnswer in this order, short and concrete:\n1. What it does (plain words)\n2. Key functions (name -> what it does, one line each)\n3. Connections (what calls it / what it calls, by file name)\n4. Things to be careful about when changing it` },
  ], 1800, 0.4, 'smart')
}

const explainScan = async ({ scanResult, projectContext }) => {
  const routes = (scanResult.files || []).filter(f => f.type === 'route').map(f => `${f.name}: ${f.routes?.map(r => `${r.method} ${r.path}`).join(', ') || ''}`).join('\n')
  return raceProviders([{ role: 'user', content: `Project:${projectContext?.projectName} Files:${scanResult.summary?.totalFiles}\nRoutes:\n${routes || 'none'}\nSummarize + list main API endpoints.` }], 800, 0.7)
}

const explainSnippet = async ({ snippet, filePath }) =>
  raceProviders([{ role: 'user', content: `Explain in 2-3 sentences:\n\`\`\`\n${snippet.slice(0, 800)}\n\`\`\`\nFile:${require('path').basename(filePath)}` }], 300, 0.5)

const retrieveRelevantFiles = async (projectId, message, topK = 4) => {
  try {
    const scan = await require('../models/ScanResult').findOne({ project: projectId }).sort({ createdAt: -1 })
    return scan ? findRelevantFiles(message, scan).slice(0, topK) : []
  } catch { return [] }
}

const indexProject = async (projectId, scanResult) => {
  console.log(`[RAG] Indexed ${scanResult?.files?.length || 0} files`)
  return { indexed: scanResult?.files?.length || 0 }
}

const getStatus = providers.getStatus

module.exports = { streamComplete, chat, streamChat, explainFile, explainScan, explainSnippet, completeWithFallback, raceProviders, collaborateProviders, buildChatMessages, retrieveRelevantFiles, indexProject, getStatus, setOfficeMode: providers.setOfficeMode, checkHealth: providers.checkHealth }
