// services/providers.js — Phase 1 provider layer
// - Models are discovered live from each provider's /models endpoint (no stale hard-coded names)
// - Sequential priority + fallback (no "race" that burns every free quota at once)
// - Per-provider cooldown on 429 / bad key, per-model blacklist on 404, hard timeouts, no SDK auto-retry
// - Office Mode: only private/local providers (Ollama or a company-approved endpoint) are ever called

const OpenAI = require('openai')

const PUBLIC = {
  groq:       { env: 'GROQ_API_KEY',       url: 'https://api.groq.com/openai/v1' },
  cerebras:   { env: 'CEREBRAS_API_KEY',   url: 'https://api.cerebras.ai/v1' },
  gemini:     { env: 'GEMINI_API_KEY',     url: 'https://generativelanguage.googleapis.com/v1beta/openai/' },
  mistral:    { env: 'MISTRAL_API_KEY',    url: 'https://api.mistral.ai/v1' },
  openrouter: { env: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1', freeOnly: true },
  together:   { env: 'TOGETHER_API_KEY',   url: 'https://api.together.xyz/v1' },
  deepseek:   { env: 'DEEPSEEK_API_KEY',   url: 'https://api.deepseek.com/v1' },
  nvidia:     { env: 'NVIDIA_API_KEY',     url: 'https://integrate.api.nvidia.com/v1' },       // build.nvidia.com — many big open (coding) models, ~40 req/min
  sambanova:  { env: 'SAMBANOVA_API_KEY',  url: 'https://api.sambanova.ai/v1' },
  cloudflare: { env: 'CLOUDFLARE_API_KEY', url: null },                                          // Workers AI; also set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_MODELS
  // Optional, paid: Claude through Anthropic's OpenAI-compatible endpoint. Best quality for the Copilot agent; set ANTHROPIC_MODELS to pin a model.
  anthropic:  { env: 'ANTHROPIC_API_KEY',  url: 'https://api.anthropic.com/v1/' },
}
const PRIVATE_NAMES = ['private', 'ollama']
const DEFAULT_ORDER = ['private', 'anthropic', 'groq', 'cerebras', 'gemini', 'nvidia', 'sambanova', 'cloudflare', 'mistral', 'openrouter', 'together', 'deepseek', 'ollama']

// Only used if a provider's /models call fails. Override with <NAME>_MODELS=a,b in .env
const FALLBACK_MODELS = {
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  gemini: ['gemini-2.5-flash'],
  cerebras: ['llama-3.3-70b'],
  mistral: ['mistral-small-latest'],
  anthropic: ['claude-sonnet-5-5'],
  cloudflare: ['@cf/meta/llama-3.3-70b-instruct-fp8-fast'],
  nvidia: ['meta/llama-3.3-70b-instruct'],
}

const MAX_TRIES   = +process.env.AI_MAX_TRIES || 6
const MODELS_TTL  = 30 * 60 * 1000
const state = {
  officeMode: String(process.env.OFFICE_MODE || '').toLowerCase() === 'true',
  clients: {}, models: {}, cooldown: {}, badModels: new Set(), badVision: new Map(), stats: {},
}

// ── config / clients ─────────────────────────────────────────────
const validKey = (k) => !!k && k.length >= 8 && !/your_|_here|xxxx/i.test(k)

// Several keys for one provider: GROQ_API_KEYS=key1,key2,key3 (and/or GROQ_API_KEY). Each key is its own "account"
// named groq, groq#2, groq#3 — with its own cooldown and stats — so a rate limit on one key moves on to the next one.
const baseOf = (name) => String(name).split('#')[0]
const idxOf = (name) => (String(name).includes('#') ? Math.max(0, parseInt(String(name).split('#')[1], 10) - 1) : 0)
const keysOf = (base) => {
  const p = PUBLIC[base]; if (!p) return []
  const raw = [...String(process.env[`${p.env}S`] || '').split(','), process.env[p.env]].map(k => (k || '').trim()).filter(validKey)
  return [...new Set(raw)]
}
const variants = (base) => {
  if (!PUBLIC[base]) return [base]
  const n = keysOf(base).length
  return n <= 1 ? [base] : Array.from({ length: n }, (_, i) => (i === 0 ? base : `${base}#${i + 1}`))
}

const providerConfig = (name) => {
  if (name === 'private') {
    const url = process.env.PRIVATE_API_BASE_URL
    if (!url) return null
    return { url, key: process.env.PRIVATE_API_KEY || 'none', pinned: process.env.PRIVATE_MODEL ? [process.env.PRIVATE_MODEL] : null }
  }
  if (name === 'ollama') {
    // Opt-in: only active when you set OLLAMA_MODEL, OLLAMA_BASE_URL or OLLAMA_ENABLED=true
    const on = process.env.OLLAMA_MODEL || process.env.OLLAMA_BASE_URL || String(process.env.OLLAMA_ENABLED).toLowerCase() === 'true'
    if (!on || String(process.env.OLLAMA_ENABLED).toLowerCase() === 'false') return null
    return { url: process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1', key: 'ollama', pinned: process.env.OLLAMA_MODEL ? [process.env.OLLAMA_MODEL] : null }
  }
  const base = baseOf(name), p = PUBLIC[base]
  if (!p) return null
  const key = keysOf(base)[idxOf(name)]
  if (!key) return null     // (the old "Gemini key must start with AIza" rule is gone: newer Google keys look different)
  const B = base.toUpperCase()
  let url = process.env[`${B}_BASE_URL`] || p.url
  if (base === 'cloudflare' && !process.env[`${B}_BASE_URL`]) { const acc = process.env.CLOUDFLARE_ACCOUNT_ID; if (!acc) return null; url = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/v1` }
  const pinEnv = process.env[`${B}_MODELS`]
  return { url, key, freeOnly: p.freeOnly, pinned: pinEnv ? pinEnv.split(',').map(x => x.trim()).filter(Boolean) : null }
}

const getClient = (name) => {
  if (state.clients[name]) return state.clients[name]
  const cfg = providerConfig(name)
  if (!cfg) return null
  // maxRetries:0 — the SDK's silent retries on 429/5xx are a big hidden source of slowness
  return (state.clients[name] = new OpenAI({ apiKey: cfg.key, baseURL: cfg.url, maxRetries: 0 }))
}

// prefer: providers to try first for this call (e.g. big prompts → high token-per-minute providers)
const order = (prefer = []) => {
  const custom = (process.env.AI_PROVIDER_ORDER || '').split(',').map(x => x.trim()).filter(Boolean)
  const base = custom.length ? custom : DEFAULT_ORDER
  const first = (prefer || []).map(x => x.trim()).filter(x => base.includes(x))
  const bases = [...new Set([...first, ...base])]
  return bases.flatMap(variants).filter(n => (state.officeMode ? PRIVATE_NAMES.includes(n) : true))
}

const isCooling = (name) => (state.cooldown[name] || 0) > Date.now()
const cool = (name, ms) => { state.cooldown[name] = Date.now() + ms }
const stat = (name) => (state.stats[name] ||= { ok: 0, fail: 0, lastMs: null, lastError: null, lastModel: null })

// ── model discovery + ranking ────────────────────────────────────
const NON_CHAT = /embed|whisper|tts|speech|guard|moderat|rerank|image|imagen|dall|audio|transcri|veo|lyria|aqa|robotics|learnlm|safeguard|orpheus|playai/i
const sizeOf = (id) => {
  const moe = id.match(/(\d+)x(\d+)b/i)
  if (moe) return +moe[1] * +moe[2]
  const m = id.match(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/i)
  return m ? parseFloat(m[1]) : 0
}
const rank = (id, quality) => {
  const s = sizeOf(id)
  if (quality === 'fast') return -((s || 30) < 7 ? 1000 : Math.abs((s || 30) - 20)) // mid-size, quick
  let v = s
  if (/gemini/i.test(id)) {
    v += /pro/i.test(id) ? 100 : /lite/i.test(id) ? 20 : 60
    v += (parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/i) || [])[1]) || 0) * 5
  }
  if (/mistral-(large|medium)|codestral/i.test(id)) v += 60
  if (/coder/i.test(id)) v += 15
  if (/r1|reason|think/i.test(id)) v -= 40   // slow, emits long thoughts
  if (/preview|exp\b/i.test(id)) v -= 5
  return v
}

const discover = async (name) => {
  const cached = state.models[name]
  if (cached && cached.exp > Date.now()) return cached.list
  const cfg = providerConfig(name)
  if (!cfg) return []
  let list = []
  if (cfg.pinned?.length) list = cfg.pinned.map(id => ({ id }))
  else {
    try {
      const client = getClient(name)
      const ctrl = new AbortController()
      const t = setTimeout(() => ctrl.abort(), 6000)
      const page = await client.models.list({ signal: ctrl.signal }).finally(() => clearTimeout(t))
      list = (page.data || [])
        .filter(m => m.active !== false)
        .map(m => ({ id: String(m.id || '').replace(/^models\//, '') }))
        .filter(m => m.id && !NON_CHAT.test(m.id) && m.id !== 'openrouter/auto')
      if (cfg.freeOnly) list = list.filter(m => m.id.endsWith(':free'))
    } catch (e) {
      list = (FALLBACK_MODELS[baseOf(name)] || []).map(id => ({ id }))
      state.models[name] = { list, exp: Date.now() + 2 * 60 * 1000 } // retry discovery sooner
      return list
    }
  }
  state.models[name] = { list, exp: Date.now() + MODELS_TTL }
  return list
}

// Models that can read images (pasted screenshots). Checked against the model id, not the provider name.
const VISION_RE = /(?:^|[\/_.:-])vl(?:$|[\/_.:-])|vision|gemini|gemma-?[34]|gpt-4o|gpt-4\.1|gpt-5|claude|pixtral|llava|internvl|llama-?4|qwen[\w.-]*vl|omni|multimodal/i
const isVisionModel = (id) => VISION_RE.test(String(id || ''))

// a model that failed an image call is only skipped for vision calls (never blacklisted for text calls)
const isBadVision = (name, id) => (state.badVision.get(`${name}/${id}`) || 0) > Date.now()
const modelsFor = async (name, quality, opts = {}) => {
  let list = await discover(name)
  if (opts.vision) list = list.filter(m => isVisionModel(m.id) && !isBadVision(name, m.id))
  else list = list.filter(m => !state.badModels.has(`${name}/${m.id}`))
  const pinned = !!providerConfig(name)?.pinned
  const sorted = pinned ? list : [...list].sort((a, b) => rank(b.id, quality) - rank(a.id, quality))
  return sorted.slice(0, quality === 'fast' ? 2 : 3).map(m => m.id)
}

const candidates = async (quality, prefer, opts = {}) => {
  const names = order(prefer).filter(n => getClient(n))
  const lists = await Promise.all(names.map(async n => (isCooling(n) ? [] : (await modelsFor(n, quality, opts)).map(model => ({ name: n, model })))))
  return lists.flat()
}

// ── error handling ───────────────────────────────────────────────
// Reasoning models (nemotron, qwen3, gemma-4 ...) spend the start of max_tokens on an internal
// "<thought>" block. Small helper calls (commit messages, titles, health pings) starved the visible
// answer and came back empty → "422 empty response". Give them a real budget.
const REASONING_HINT = /nemotron|qwen3|gemma-4|gpt-oss|magistral|deepseek-r|reason|think/i
const budgetFor = (model, maxTokens) => (REASONING_HINT.test(String(model || '')) ? Math.max(maxTokens, 512) : maxTokens)

const cleanText = (t) => {
  let s = String(t || '').replace(/<(think|thinking|thought)>[\s\S]*?<\/\1>/gi, '')
  // an opening thought block that never closes means the answer was cut off inside the reasoning
  if (/^\s*<(think|thinking|thought)>/i.test(s)) s = ''
  return s.trim()
}

const tag = (c) => (c.model && c.model.startsWith(`${baseOf(c.name)}/`) ? c.model : `${c.name}/${c.model}`)
const isAbort = (e) => !!e && (e.name === 'APIUserAbortError' || e.name === 'AbortError')
const errCode = (e) => e?.code || e?.cause?.code || e?.cause?.cause?.code || e?.cause?.errno || ''
const reasonOf = (e) => {
  if (isAbort(e)) return 'timeout'
  const status = e?.status
  if (!status) {
    if (/ENOTFOUND|EAI_AGAIN/i.test(errCode(e)) || /ENOTFOUND|EAI_AGAIN/i.test(String(e?.message || ''))) return 'DNS failed'
    return 'network error'
  }
  if (status === 429) return 'rate-limited (429)'
  if (status === 401 || status === 403) return `auth failed (${status}) — check the API key`
  if (status === 404) return 'model not found (404)'
  if (status === 422) return 'empty answer (422)'
  if (status >= 500) return `server error (${status})`
  return `HTTP ${status}`
}
// Network/DNS blips and upstream 5xx are usually transient; a 429 is handled by cooling the provider instead.
const retryable = (e) => {
  const s = e?.status
  if (s === undefined || s === null) return !isAbort(e)
  return s >= 500 || s === 408 || s === 409 || s === 425
}
const RETRY_DELAYS = [600, 1800]      // 600ms, then 1.8s — enough for a flaky Wi-Fi/DNS blip without stalling the agent
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// True only when the error says THIS model cannot take images (not a transient 5xx/timeout).
const looksUnsupportedImage = (e) => {
  const st = e?.status, msg = String(e?.message || '')
  if (st === 422 && /empty response/i.test(msg)) return false
  if (st === 400 || st === 415) return true
  if (st === 422) return /image|vision|content|media/i.test(msg)
  if (st && st >= 500) return false
  return /not support|unsupported|invalid.{0,20}(image|content|media)|(image|content|media).{0,20}invalid|cannot read/i.test(msg)
}

const handleError = (c, e, opts = {}) => {
  const s = stat(c.name)
  s.fail++
  const status = e.status
  const aborted = isAbort(e)
  const unsupported = !!opts.vision && looksUnsupportedImage(e)
  s.lastError = unsupported ? `cannot read images (${reasonOf(e)})` : reasonOf(e)
  if (unsupported) {
    // this model cannot take images: skip it for image calls for 30 min, never blacklist it for text calls
    state.badVision.set(`${c.name}/${c.model}`, Date.now() + 30 * 60 * 1000)
    console.warn(`[AI] ✗ ${tag(c)} → ${s.lastError}`)
    return
  }
  if (status === 429) {
    const ra = parseFloat(e.headers?.['retry-after'])
    cool(c.name, Math.min(Math.max((ra || 60) * 1000, 15000), 10 * 60 * 1000))
  } else if (status === 401 || status === 403) cool(c.name, 10 * 60 * 1000)
  else if ((status === 404 || status === 400) && !opts.noBlacklist) state.badModels.add(`${c.name}/${c.model}`)
  // 422 "empty response" / timeout / 5xx: temporary upstream hiccup — skip the model only briefly, never permanently.
  else if (status === 422 || aborted || (status && status >= 500)) {
    const key = `${c.name}/${c.model}`
    state.badModels.add(key); setTimeout(() => state.badModels.delete(key), status === 422 ? 90 * 1000 : 45 * 1000)
  }
  // No status = connection/DNS/TLS failure on this machine. The model is fine: do NOT blacklist it.
  console.warn(`[AI] ✗ ${tag(c)} → ${s.lastError}`)
}

const providerFailure = (errors) => {
  const shown = [...new Set(errors)].slice(-5).join(', ') || 'none tried'
  const allNet = errors.length > 0 && errors.every(e => /network error|DNS failed|timeout/.test(e))
  return new Error(`All AI providers failed (${shown}).` + (allNet
    ? ' This computer could not reach any provider — check internet / Wi-Fi-hotspot, or set DNS to 1.1.1.1 / 8.8.8.8, then retry.'
    : ' Open the provider status panel to see details.'))
}

const noProviderMsg = () => {
  if (state.officeMode) return 'Office Mode is ON but no private provider is reachable. Start Ollama (set OLLAMA_MODEL) or set PRIVATE_API_BASE_URL / PRIVATE_API_KEY / PRIVATE_MODEL in backend/.env'
  const configured = order().filter(n => getClient(n))
  if (!configured.length) return 'No AI provider available. Add at least one key (GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY...) in backend/.env, or run Ollama locally'
  const waits = configured.map(n => (state.cooldown[n] || 0) - Date.now()).filter(ms => ms > 0)
  if (waits.length) {
    const wait = Math.min(...waits)
    return `All AI providers are cooling down after a rate limit (${configured.filter(n => isCooling(n)).join(', ')}). Retry in about ${Math.ceil(wait / 1000)}s — this is a free-tier limit, not a configuration problem.`
  }
  return `All configured AI providers (${configured.join(', ')}) are temporarily paused after recent errors. Retry in a few seconds — see the provider status panel or backend logs for the exact reason.`
}

const autoQuality = (q, maxTokens) => q || (maxTokens <= 800 ? 'fast' : 'smart')

// ── public API ───────────────────────────────────────────────────
// timeoutMs / maxTries are optional: small helper calls (git commit messages, titles) can fail fast.
const complete = async ({ messages, maxTokens = 2048, temperature = 0.7, quality, prefer, timeoutMs, maxTries, vision = false }) => {
  const q = autoQuality(quality, maxTokens)
  const cands = await candidates(q, prefer, { vision: !!vision })
  if (!cands.length) {
    if (vision) throw new Error('No vision-capable model is available right now. Keep a vision model (e.g. NVIDIA nemotron-3.5-super-vl, Gemini flash, OpenRouter super-vl:free) in backend/.env — or wait a few seconds if a provider is cooling down.')
    throw new Error(noProviderMsg())
  }
  const errors = []
  const limit = Math.max(1, maxTries || MAX_TRIES)
  const deadline = timeoutMs ? Date.now() + timeoutMs : Infinity
  let tries = 0
  for (const c of cands) {
    if (isCooling(c.name)) continue
    if (tries++ >= limit) break
    const budget = budgetFor(c.model, maxTokens)
    for (let attempt = 0; ; attempt++) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) { if (!attempt) errors.push(`${c.name}: time budget used up`); break }
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), Math.min(20000 + budget * 9, remaining))
      const t0 = Date.now()
      try {
        const res = await getClient(c.name).chat.completions.create(
          { model: c.model, messages, max_tokens: budget, temperature }, { signal: ctrl.signal })
        const text = cleanText(res.choices?.[0]?.message?.content)
        if (!text) throw Object.assign(new Error('empty response'), { status: 422 })
        const s = stat(c.name); s.ok++; s.lastMs = Date.now() - t0; s.lastModel = c.model; s.lastError = null
        console.log(`[AI] ✓ ${tag(c)} ${s.lastMs}ms`)
        clearTimeout(timer)
        return { text, provider: c.name, model: c.model, ms: s.lastMs }
      } catch (e) {
        clearTimeout(timer)
        // Connection/DNS blip or upstream 5xx before the answer started: retry the SAME provider after a short pause.
        const maxRetries = e.status >= 500 ? 1 : RETRY_DELAYS.length
        const canRetry = retryable(e) && attempt < maxRetries && !isCooling(c.name) && Date.now() + RETRY_DELAYS[attempt] < deadline
        if (canRetry) {
          console.warn(`[AI] ↻ ${tag(c)} → ${reasonOf(e)} — retry ${attempt + 1}/${maxRetries} in ${RETRY_DELAYS[attempt]}ms`)
          await sleep(RETRY_DELAYS[attempt])
          continue
        }
        handleError(c, e, { vision: !!vision, noBlacklist: !!vision })
        errors.push(`${c.name}: ${vision && looksUnsupportedImage(e) ? 'model cannot read images' : reasonOf(e)}`)
        break
      }
    }
  }
  throw vision ? new Error(`Could not read the screenshot with any vision model (${[...new Set(errors)].slice(-4).join(', ')}).`) : providerFailure(errors)
}

const stream = async function* ({ messages, maxTokens = 2048, temperature = 0.7, quality, prefer }) {
  const q = autoQuality(quality, maxTokens)
  const cands = await candidates(q, prefer)
  if (!cands.length) throw new Error(noProviderMsg())
  const errors = []
  let tries = 0
  for (const c of cands) {
    if (isCooling(c.name)) continue
    if (tries++ >= MAX_TRIES) break
    const budget = budgetFor(c.model, maxTokens)
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController()
      let idle = setTimeout(() => ctrl.abort(), 20000)   // first token budget
      const bump = () => { clearTimeout(idle); idle = setTimeout(() => ctrl.abort(), 30000) }
      let full = '', started = false, t0 = Date.now()
      try {
        const s = await getClient(c.name).chat.completions.create(
          { model: c.model, messages, max_tokens: budget, temperature, stream: true }, { signal: ctrl.signal })
        console.log(`[AI stream] → ${tag(c)}${attempt ? ` (retry ${attempt})` : ''}`)
        for await (const chunk of s) {
          const d = chunk.choices?.[0]?.delta?.content
          bump()
          if (d) { if (!started) { started = true; const st = stat(c.name); st.lastMs = Date.now() - t0 } full += d; yield { type: 'delta', text: d } }
        }
        clearTimeout(idle)
        if (full) { const st = stat(c.name); st.ok++; st.lastModel = c.model; st.lastError = null; yield { type: 'done', full: cleanText(full) }; return }
        throw Object.assign(new Error('empty stream'), { status: 422 })
      } catch (e) {
        clearTimeout(idle)
        if (started) {
          handleError(c, e)
          throw new Error(`Stream from ${c.name} broke midway (${reasonOf(e)}): ${e.message}`) // can't switch after tokens were sent
        }
        const maxRetries = e.status >= 500 ? 1 : RETRY_DELAYS.length
        if (retryable(e) && attempt < maxRetries && !isCooling(c.name)) {
          console.warn(`[AI] ↻ stream ${tag(c)} → ${reasonOf(e)} — retry ${attempt + 1}/${maxRetries} in ${RETRY_DELAYS[attempt]}ms`)
          await sleep(RETRY_DELAYS[attempt]); t0 = Date.now()
          continue
        }
        handleError(c, e)
        errors.push(`${c.name}: ${reasonOf(e)}`)
        break
      }
    }
  }
  throw new Error(`All AI providers failed to stream (${[...new Set(errors)].slice(-5).join(', ') || 'none tried'}). Open the provider status panel to see details.`)
}

const getStatus = () => {
  const details = {}
  const active = []
  for (const n of [...Object.keys(PUBLIC).flatMap(variants), ...PRIVATE_NAMES]) {
    const hasKey = !!getClient(n)
    const s = stat(n)
    const allowed = order().includes(n)
    details[n] = {
      hasKey, allowed, private: PRIVATE_NAMES.includes(n),
      coolingSec: isCooling(n) ? Math.ceil((state.cooldown[n] - Date.now()) / 1000) : 0,
      models: (state.models[n]?.list || []).slice(0, 5).map(m => m.id),
      ok: s.ok, fail: s.fail, lastMs: s.lastMs, lastError: s.lastError, lastModel: s.lastModel,
    }
    if (hasKey && allowed) active.push(n)
  }
  const providers = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, v.hasKey]))
  return {
    providers, active, count: active.length, details, officeMode: state.officeMode,
    mode: state.officeMode ? `🔒 OFFICE (private only: ${active.join(', ') || 'none'})` : active.length ? `⚡ ${active.length} provider(s), priority + fallback` : '❌ No provider configured',
  }
}

const setOfficeMode = (on) => { state.officeMode = !!on; return getStatus() }

// Tiny ping per provider so the UI can show real green/red
const checkHealth = async () => {
  const out = {}
  await Promise.all(order().filter(n => getClient(n)).map(async (n) => {
    const t0 = Date.now()
    try {
      const [model] = await modelsFor(n, 'fast')
      if (!model) throw new Error('no models found')
      await getClient(n).chat.completions.create({ model, messages: [{ role: 'user', content: 'Reply with: OK' }], max_tokens: budgetFor(model, 64) }, { signal: AbortSignal.timeout(30000) })
      stat(n).ok++; stat(n).lastMs = Date.now() - t0; stat(n).lastError = null
      out[n] = { ok: true, model, ms: Date.now() - t0 }
    } catch (e) {
      handleError({ name: n, model: 'health' }, e)
      out[n] = { ok: false, error: stat(n).lastError }
    }
  }))
  return out
}

module.exports = { baseOf, keysOf, order, complete, stream, getStatus, setOfficeMode, checkHealth, cleanText, budgetFor, reasonOf, providerFailure, isVisionModel, VISION_RE }
