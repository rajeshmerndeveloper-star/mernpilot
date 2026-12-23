// services/doctor.js
// AI Project Doctor — Phase 3.2 (+ related-file awareness)
// Flow: paste error -> find the likely file (RAG) -> also pull in directly
// related files (import graph, same approach as multiFix.js) -> AI proposes
// full corrected versions of whichever files actually need it -> diff shown
// -> user clicks Apply -> we back up the original and write the new content.
//
// Why related files matter: a bug in one file is very often CAUSED by
// something in a file it imports (or breaks a file that imports it) — e.g. a
// component crashes because a hook it imports doesn't export what it expects.
// Fixing only the crashing file in isolation can miss the real root cause.

const fs = require('fs')
const path = require('path')
const { diffLines } = require('diff')
const gemini = require('./gemini')
const rag = require('./rag')
const fileHistory = require('./fileHistory')
const { findRelatedFiles } = require('./multiFix')

const FILE_START = '===FILE:'
const FILE_END   = '===ENDFILE==='

// ── Step 1: figure out which file the error is most likely about ────────────
const locateFile = async (projectId, errorText, scanResult) => {
  // RAG retrieval first (semantic match against error text)
  const ragMatches = await rag.retrieveRelevantFiles(projectId, errorText, 3).catch(() => [])
  if (ragMatches.length) return ragMatches[0]

  // Fallback: plain filename mention in the stack trace (e.g. "at authController.js:42")
  const mentioned = scanResult?.files?.find(f => errorText.includes(f.name))
  if (mentioned) return { filePath: mentioned.path, fileName: mentioned.name, fileType: mentioned.type }

  return null
}

// ── Deterministic "missing module" detection ─────────────────────────────────
// "Cannot find module 'x'" / MODULE_NOT_FOUND is a dependency problem, not a
// code problem — the right fix is `npm install x`, not editing source to
// remove the import. Detecting this ourselves (not relying on the AI to
// notice) means we can offer the correct action instead of a wrong "fix".
const detectMissingModule = (errorText) => {
  const m = errorText.match(/Cannot find module ['"]([^'"]+)['"]/)
    || errorText.match(/MODULE_NOT_FOUND[\s\S]*?['"]([a-zA-Z0-9@/_-]+)['"]/)
  if (!m) return null
  const spec = m[1]
  if (spec.startsWith('.') || spec.startsWith('/')) return null // a local file path, not an npm package
  const parts = spec.split('/')
  const pkg = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  return { type: 'npm_install', package: pkg, command: `npm install ${pkg}` }
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const parseFileBlocks = (raw) => {
  const blocks = []
  const fileRe = new RegExp(`${escapeRe(FILE_START)}\\s*(.+?)\\s*\\n([\\s\\S]*?)${escapeRe(FILE_END)}`, 'g')
  let m
  while ((m = fileRe.exec(raw)) !== null) {
    let header = m[1].trim()
    let content = m[2]
    let explanation = ''
    const pipeIdx = header.indexOf('|')
    if (pipeIdx !== -1) {
      explanation = header.slice(pipeIdx + 1).replace(/^\s*EXPLANATION:\s*/i, '').trim()
      header = header.slice(0, pipeIdx).trim()
    }
    const fenced = content.match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```\s*$/)
    if (fenced) content = fenced[1]
    blocks.push({ path: header, explanation, updatedContent: content })
  }
  return blocks
}

// ── Step 2: ask the AI to trace root cause + rewrite the file(s) ────────────
const diagnose = async ({ projectId, errorText, projectContext, scanResult }) => {
  // Deterministic dependency check runs first and independent of the AI —
  // if this matches, we still ask the AI for context but the frontend leads
  // with "run this install command" rather than a risky code edit.
  const suggestedAction = detectMissingModule(errorText)

  const located = await locateFile(projectId, errorText, scanResult)
  if (!located) {
    throw new Error('Could not confidently locate which file this error belongs to. Try including the filename or stack trace line in the error text.')
  }
  if (!fs.existsSync(located.filePath)) {
    throw new Error(`Located file no longer exists on disk: ${located.filePath}`)
  }

  const originalContent = fs.readFileSync(located.filePath, 'utf-8')
  const related = findRelatedFiles(scanResult, located.filePath, 3)
    .filter(r => fs.existsSync(r.path))

  const relatedBlock = related.length
    ? '\n\n## Related files (import graph — only include one in your fix if it GENUINELY needs to change too)\n' +
      related.map(r => {
        const content = fs.readFileSync(r.path, 'utf-8').slice(0, 3000)
        return `${FILE_START} ${r.path}\n${content}\n${FILE_END}`
      }).join('\n\n')
    : ''

  const prompt = `You are MERNPilot AI Project Doctor, an expert MERN debugger.

## Error / Stack Trace
\`\`\`
${errorText.slice(0, 3000)}
\`\`\`

## Project
${projectContext?.projectName || 'Unknown project'}

## Suspected File: ${located.fileName} (${located.filePath})
${FILE_START} ${located.filePath}
${originalContent.slice(0, 6000)}
${FILE_END}
${relatedBlock}

## Your Task
1. Explain the ROOT CAUSE of this error in 2-4 plain-English sentences — be specific about which file/line/function is wrong and why. If the real cause lives in a related file rather than the suspected file, say so.
2. Output the COMPLETE corrected content for the suspected file, AND for any related file above that genuinely also needs to change for the fix to work (most of the time this will be zero related files — only include one if it's truly necessary).
3. Fix ONLY what's needed for this error — do not rewrite unrelated code or change formatting/style elsewhere.

Respond in EXACTLY this format (no extra text outside these markers):

EXPLANATION:
<your plain English root cause explanation here>

${FILE_START} ${located.filePath}
<complete corrected content of the suspected file>
${FILE_END}

(repeat a ${FILE_START} ... ${FILE_END} block for each related file you're ALSO changing — omit entirely if none need it)`

  const raw = await gemini.completeWithFallback({
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 6000,
    temperature: 0.3, // lower temp — this is a code-fix task, not creative writing
  })

  const explanationMatch = raw.match(new RegExp(`EXPLANATION:\\s*([\\s\\S]*?)\\s*${escapeRe(FILE_START)}`))
  const explanation = explanationMatch?.[1]?.trim() || 'See suggested fix below.'
  const blocks = parseFileBlocks(raw)

  const primaryBlock = blocks.find(b => b.path === located.filePath)
  if (!primaryBlock) {
    // Model didn't follow the format — surface the explanation, no auto-apply possible
    return {
      file: located.fileName, filePath: located.filePath, explanation,
      originalContent, updatedContent: null, diff: null, canApply: false,
      relatedChanges: [], suggestedAction,
    }
  }

  const buildResult = (b, original) => {
    const updatedContent = b.updatedContent.endsWith('\n') ? b.updatedContent : b.updatedContent + '\n'
    const diff = diffLines(original, updatedContent).map(p => ({ added: !!p.added, removed: !!p.removed, value: p.value }))
    return { updatedContent, diff, canApply: updatedContent !== original }
  }

  const primaryResult = buildResult(primaryBlock, originalContent)

  const relatedChanges = blocks
    .filter(b => b.path !== located.filePath)
    .map(b => {
      let origRelated = ''
      try { origRelated = fs.readFileSync(b.path, 'utf-8') } catch { return null }
      const r = buildResult(b, origRelated)
      if (!r.canApply) return null
      return {
        path: b.path, name: b.path.split(/[\\/]/).pop(), explanation: b.explanation || '',
        originalContent: origRelated, ...r,
      }
    })
    .filter(Boolean)

  return {
    file: located.fileName,
    filePath: located.filePath,
    explanation,
    originalContent,
    ...primaryResult,
    relatedChanges,
    suggestedAction,
  }
}

// ── Step 3: apply the fix ────────────────────────────────────────────────────
// The previous content goes into FileVersion history first (source 'ai'), so
// Undo and the editor's History panel both work, and no stray backup files
// are left inside the user's project.
const applyFix = async ({ filePath, updatedContent, projectId, label }) => {
  if (typeof updatedContent !== 'string') throw new Error('updatedContent is required.')
  if (!fs.existsSync(filePath)) throw new Error('File not found on disk.')
  const snap = await fileHistory.snapshotVersion({ projectId, filePath, source: 'ai', label: label || 'AI-applied fix' })
  if (!snap) throw new Error('Could not back up the current file, so it was left untouched.')
  fs.writeFileSync(filePath, updatedContent, 'utf-8')
  return { filePath, versionId: snap._id.toString() }
}

// ── Undo: restore the most recent AI snapshot of this file ───────────────────
const undoFix = async ({ filePath, projectId }) => {
  const FileVersion = require('../models/FileVersion')
  const last = await FileVersion.findOne({ project: projectId, filePath, source: 'ai' }).sort({ createdAt: -1 })
  if (!last) throw new Error('No backup found for this file.')
  const r = await fileHistory.restoreVersion({ projectId, filePath, versionId: last._id })
  // the "restore" snapshot must not be the next undo target, and the used AI snapshot is consumed
  await FileVersion.deleteOne({ _id: last._id })
  return { filePath, restored: true, content: r.content }
}

module.exports = { diagnose, applyFix, undoFix }
