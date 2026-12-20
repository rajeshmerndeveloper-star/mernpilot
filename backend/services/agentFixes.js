// services/agentFixes.js — preview / apply / rollback of AI-proposed file changes.
// Every path goes through taskParse.resolveInProject (blocks .env*, node_modules, .git, escapes).
const fs = require('fs')
const path = require('path')
const Diff = require('diff')
const { resolveInProject, relOf } = require('./taskParse')
const fileHistory = require('./fileHistory')

const MAX_FILE_BYTES = 400 * 1024


// Turn raw fixes [{filePath, content}] into reviewable changes with unified diffs. Touches nothing on disk.
const preview = (fixes, projectPath) => {
  const changes = [], rejected = []
  const seen = new Set()
  for (const f of fixes || []) {
    try {
      if (typeof f.content !== 'string') throw new Error('No content')
      if (Buffer.byteLength(f.content) > MAX_FILE_BYTES) throw new Error('File too large for an automatic change')
      const abs = resolveInProject(projectPath, f.filePath)
      const rel = relOf(projectPath, abs)
      if (seen.has(rel)) continue
      seen.add(rel)
      const isNew = !fs.existsSync(abs)
      if (!isNew && fs.statSync(abs).isDirectory()) throw new Error('Is a directory')
      const original = isNew ? '' : fs.readFileSync(abs, 'utf-8')
      const same = original === f.content
      const patch = Diff.createTwoFilesPatch(`a/${rel}`, `b/${rel}`, original, f.content, '', '', { context: 3 })
      let added = 0, removed = 0
      for (const p of Diff.structuredPatch(rel, rel, original, f.content, '', '', { context: 0 }).hunks)
        for (const l of p.lines) { if (l[0] === '+') added++; else if (l[0] === '-') removed++ }
      changes.push({ path: rel, isNew, unchanged: same, added, removed, patch, content: f.content })
    } catch (e) { rejected.push({ path: f.filePath, reason: e.message }) }
  }
  return { changes, rejected }
}

// Write changes to disk. Each existing file is snapshotted first; ids are returned so the UI can undo.
const apply = async (fixes, projectPath, projectId, source = 'agent-fix') => {
  const applied = [], failed = []
  for (const f of fixes || []) {
    try {
      if (typeof f.content !== 'string') throw new Error('No content')
      const abs = resolveInProject(projectPath, f.filePath)
      const rel = relOf(projectPath, abs)
      const isNew = !fs.existsSync(abs)
      let versionId = null
      if (!isNew) {
        const snap = await fileHistory.snapshotVersion({ projectId, filePath: abs, source })
        versionId = snap?._id?.toString() || null
        if (!versionId) throw new Error('Could not back up the current file, so it was left untouched')
      } else fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, f.content, 'utf-8')
      applied.push({ path: rel, isNew, versionId })
    } catch (e) { failed.push({ path: f.filePath, reason: e.message }) }
  }
  return { applied, failed }
}

// Undo an apply(): restore snapshots; delete files that the apply created.
const rollback = async (items, projectPath, projectId) => {
  const restored = [], failed = []
  for (const it of items || []) {
    try {
      const abs = resolveInProject(projectPath, it.path)
      const rel = relOf(projectPath, abs)
      if (it.isNew) { if (fs.existsSync(abs)) fs.unlinkSync(abs); restored.push({ path: rel, removed: true }); continue }
      if (!it.versionId) throw new Error('No backup id for this file')
      await fileHistory.restoreVersion({ projectId, filePath: abs, versionId: it.versionId })
      restored.push({ path: rel, removed: false })
    } catch (e) { failed.push({ path: it.path, reason: e.message }) }
  }
  return { restored, failed }
}

module.exports = { preview, apply, rollback }
