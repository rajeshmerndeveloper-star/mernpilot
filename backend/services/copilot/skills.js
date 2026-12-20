// services/copilot/skills.js — Claude-style "skills": a folder with a SKILL.md that teaches the agent HOW to do one kind of job.
//   backend/skills/<name>/SKILL.md              built-in skills (shipped with MERNPilot)
//   <project>/.mernpilot/skills/<name>/SKILL.md the team's own skills (committed with the code; same name overrides a built-in)
//   <home>/skills-online/<name>/SKILL.md        skills fetched on demand from the online libraries (cache; never overrides built-ins)
// Progressive disclosure: the prompt lists only the skills that look relevant (hybrid router); the agent calls load_skill for the body.
const fs = require('fs')
const os = require('os')
const path = require('path')

const BUILTIN = path.join(__dirname, '..', '..', 'skills')
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/
const MAX_BODY = 12000
const STOP = new Set('the and for with that this from into when how what where which should would could please want need make add new use using can will have has are was were you your our not but all any also just then than them they been being does did done get got out off over under more most some such only own same too very one two via per api'.split(' '))
const toks = (s) => [...new Set((String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || []).filter(w => !STOP.has(w)))]
const collapse = (s) => String(s || '').replace(/\s+/g, ' ').trim()
const home = () => process.env.MERNPILOT_HOME || path.join(os.homedir(), '.mernpilot')
const onlineDir = () => path.join(home(), 'skills-online')

// YAML-ish frontmatter: "key: value" plus folded (>) and literal (|) multi-line values, as used by online skills.
const parse = (text) => {
  const m = String(text || '').replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) return null
  const meta = {}
  const lines = m[1].split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    let val = kv[2].trim()
    if (/^[>|][+-]?$/.test(val)) {
      const folded = val[0] === '>'
      const block = []
      let j = i + 1
      while (j < lines.length && (/^[ \t]+/.test(lines[j]) || !lines[j].trim())) { block.push(lines[j].replace(/^[ \t]+/, '')); j++ }
      while (block.length && !block[block.length - 1].trim()) block.pop()
      val = folded ? block.map(x => x.trim()).filter(Boolean).join(' ') : block.join('\n')
      i = j - 1
    } else val = val.replace(/^["']|["']$/g, '')
    meta[key] = val.trim()
  }
  return { meta, body: m[2] }
}
// Online cache first, then built-ins (built-ins win), then project skills (project wins over everything).
const sources = (root) => [
  { dir: onlineDir(), source: 'online' },
  { dir: BUILTIN, source: 'builtin' },
  ...(root ? [{ dir: path.join(path.resolve(root), '.mernpilot', 'skills'), source: 'project' }] : []),
]

const list = (root) => {
  const byName = new Map()
  for (const { dir, source } of sources(root)) {
    let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) } catch { continue }
    for (const name of names) {
      if (!NAME_RE.test(name)) continue
      const file = path.join(dir, name, 'SKILL.md')
      let parsed; try { parsed = parse(fs.readFileSync(file, 'utf-8')) } catch { continue }
      if (!parsed || !parsed.meta.description) continue
      byName.set(name, { name, description: collapse(parsed.meta.description).slice(0, 300), triggers: (parsed.meta.triggers || '').split(',').map(s => s.trim()).filter(Boolean), source, file })
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

const load = (root, name) => {
  const n = String(name || '').trim().toLowerCase()
  const s = list(root).find(x => x.name === n)
  if (!s) return null
  const parsed = parse(fs.readFileSync(s.file, 'utf-8'))
  if (!parsed) return null
  const dir = path.dirname(s.file)
  let files = []; try { files = fs.readdirSync(dir).filter(f => f !== 'SKILL.md' && fs.statSync(path.join(dir, f)).isFile()).map(f => path.relative(root || dir, path.join(dir, f)).split(path.sep).join('/')) } catch {}
  return { name: s.name, description: s.description, source: s.source, body: parsed.body.slice(0, MAX_BODY), files: s.source === 'project' ? files : [] }
}

// Keyword relevance scores: triggers count most, then the skill name, then the description.
const keywordScores = (skills, query) => {
  const q = toks(query)
  return skills.map(s => {
    const name = new Set(toks(s.name.replace(/-/g, ' '))), desc = new Set(toks(s.description)), trig = new Set(toks((s.triggers || []).join(' ')))
    let score = 0
    for (const t of q) { if (trig.has(t)) score += 3; if (name.has(t)) score += 2; if (desc.has(t)) score += 1 }
    return { s, score }
  })
}

// which skills look relevant to a request (keyword-only hint; used as a fallback and combined by the router)
const match = (skills, query, k = 2) => {
  const scored = keywordScores(skills, query).filter(x => x.score >= 3).sort((a, b) => b.score - a.score)
  if (!scored.length) return []
  // only keep skills that are close to the best match, so one clear winner is not diluted by a weak second
  return scored.filter(x => x.score >= scored[0].score * 0.6).slice(0, k).map(x => x.s)
}

// Prompt block: only the routed (relevant) skills get a description; every other skill stays discoverable by name.
const indexBlock = (skills) => skills.length ? skills.map(s => `- ${s.name}: ${s.description}`).join('\n') : ''
const promptBlock = (selected, all = []) => {
  if (!all.length) return ''
  const sel = (selected || []).filter(s => all.some(a => a.name === s.name))
  if (!sel.length) return `No skill strongly matches this request yet. Call find_skill with a short description of the task to search local + online skill libraries, or load_skill with any name: ${all.map(s => s.name).join(', ')}`
  const lines = sel.map(s => `- ${s.name}: ${s.description}`)
  const rest = all.filter(a => !sel.some(s => s.name === a.name))
  if (rest.length) lines.push(`Other skills (name only — load_skill works with any of these; find_skill searches local + online libraries): ${rest.map(s => s.name).join(', ')}`)
  return lines.join('\n')
}

const create = (root, { name, description, triggers = '', body }) => {
  const n = String(name || '').trim().toLowerCase()
  if (!NAME_RE.test(n)) throw new Error('Skill name: 2-49 characters, lowercase letters, digits and dashes (e.g. add-pagination).')
  const d = String(description || '').replace(/\s+/g, ' ').trim()
  if (d.length < 15) throw new Error('Description is required (15+ characters): say WHEN this skill should be used.')
  const b = String(body || '').trim()
  if (b.length < 30) throw new Error('Write the steps of the skill (at least a few lines).')
  if (b.length > MAX_BODY) throw new Error(`Skill is too long (${MAX_BODY} characters max). Keep it to the steps that matter.`)
  const dir = path.join(path.resolve(root), '.mernpilot', 'skills', n)
  fs.mkdirSync(dir, { recursive: true })
  const trig = Array.isArray(triggers) ? triggers.join(', ') : String(triggers || '')
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${n}\ndescription: ${d.slice(0, 300)}\n${trig.trim() ? `triggers: ${trig.trim().slice(0, 200)}\n` : ''}---\n\n${b}\n`, 'utf-8')
  return { name: n }
}
const remove = (root, name) => {
  const n = String(name || '').trim().toLowerCase()
  if (!NAME_RE.test(n)) return false
  const dir = path.join(path.resolve(root), '.mernpilot', 'skills', n)
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) return false
  fs.rmSync(dir, { recursive: true, force: true }); return true
}

module.exports = { list, load, match, keywordScores, create, remove, parse, indexBlock, promptBlock, toks, collapse, NAME_RE, BUILTIN, home, onlineDir }
