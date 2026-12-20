// Provider pool: multi-key rotation, key formats, per-call preference, office mode. No network.
const KEYS = ['GROQ_API_KEY', 'GROQ_API_KEYS', 'GEMINI_API_KEY', 'NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'AI_PROVIDER_ORDER', 'OFFICE_MODE', 'ANTHROPIC_API_KEY', 'CEREBRAS_API_KEY']
const saved = {}
beforeEach(() => { KEYS.forEach(k => { saved[k] = process.env[k]; delete process.env[k] }) })
afterEach(() => { KEYS.forEach(k => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }) })
const load = () => { let m; jest.isolateModules(() => { m = require('../services/providers') }); return m }

test('several keys for one provider become separate accounts, in order', () => {
  process.env.GROQ_API_KEY = 'gsk_aaaaaaaaaaaaaaaaaaaa'; process.env.GROQ_API_KEYS = 'gsk_bbbbbbbbbbbbbbbbbbbb, gsk_cccccccccccccccccccc ,gsk_aaaaaaaaaaaaaaaaaaaa'
  const p = load()
  expect(p.order().filter(n => n.startsWith('groq'))).toEqual(['groq', 'groq#2', 'groq#3'])   // duplicates removed
  expect(p.getStatus().active).toEqual(expect.arrayContaining(['groq', 'groq#2', 'groq#3']))
})

test('a Gemini key that does not start with AIza is accepted (newer key format)', () => {
  process.env.GEMINI_API_KEY = 'AQ.not-a-real-key-for-tests-only'
  expect(load().getStatus().active).toContain('gemini')
})

test('placeholder keys are ignored', () => {
  process.env.GROQ_API_KEY = 'your_key_here'; process.env.GEMINI_API_KEY = 'xxxxxxxxxxxxxxxx'
  expect(load().getStatus().active).toEqual([])
})

test('prefer puts the named providers first, without dropping the rest', () => {
  process.env.GROQ_API_KEY = 'gsk_aaaaaaaaaaaaaaaaaaaa'; process.env.GEMINI_API_KEY = 'AQ.not-a-real-key-for-tests-only'; process.env.NVIDIA_API_KEY = 'nvapi-aaaaaaaaaaaaaaaaaaaa'
  const p = load(), o = p.order(['gemini', 'nvidia']).filter(n => ['groq', 'gemini', 'nvidia'].includes(n))
  expect(o).toEqual(['gemini', 'nvidia', 'groq'])
  expect(p.order().filter(n => ['groq', 'gemini', 'nvidia'].includes(n))).toEqual(['groq', 'gemini', 'nvidia'])   // default order unchanged
})

test('AI_PROVIDER_ORDER still wins when no preference is given', () => {
  process.env.GROQ_API_KEY = 'gsk_aaaaaaaaaaaaaaaaaaaa'; process.env.GEMINI_API_KEY = 'AQ.not-a-real-key-for-tests-only'; process.env.AI_PROVIDER_ORDER = 'gemini,groq'
  expect(load().order()).toEqual(['gemini', 'groq'])
})

test('Cloudflare needs an account id', () => {
  process.env.CLOUDFLARE_API_KEY = 'cfkey_aaaaaaaaaaaaaaaaaaaa'
  expect(load().getStatus().active).not.toContain('cloudflare')
  process.env.CLOUDFLARE_ACCOUNT_ID = 'abc123'
  expect(load().getStatus().active).toContain('cloudflare')
})

test('office mode only ever lists private providers', () => {
  process.env.GROQ_API_KEY = 'gsk_aaaaaaaaaaaaaaaaaaaa'; process.env.OFFICE_MODE = 'true'
  const p = load(); expect(p.order().every(n => ['private', 'ollama'].includes(n))).toBe(true)
  expect(p.getStatus().active).toEqual([])
})
