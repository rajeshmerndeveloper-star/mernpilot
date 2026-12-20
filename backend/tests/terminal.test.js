const fs = require('fs'), os = require('os'), path = require('path')
const { canTrack, wrap, MarkerFilter } = require('../services/termMarker')
const terminal = require('../services/terminalManager')
const { scan } = require('../controllers/projectScripts')

describe('canTrack / wrap', () => {
  test('safe lines are tracked, risky ones are sent raw', () => {
    expect(canTrack('npm run dev')).toBe(true)
    expect(canTrack('cd backend && npm test')).toBe(true)
    expect(canTrack('echo "it is fine"')).toBe(true)
    for (const bad of ['sleep 5 &', 'echo hi # note', 'echo "open', "echo 'open", 'ls |', 'a &&', 'cat <<EOF', 'echo a \\', '']) expect(canTrack(bad)).toBe(false)
    expect(wrap('ls;;', 'ab12', 'linux')).toContain("ls; printf '__MPDab12__")
    expect(wrap('sleep 5 &', 'ab12', 'linux')).toBeNull()
    expect(wrap('npm test', 'ab12', 'win32')).toBe('npm test & call echo __MPDab12__%^errorlevel%__%^cd%__END__')
  })
})

describe('MarkerFilter', () => {
  const collect = (nonce = 'n1') => { const ev = []; const f = new MarkerFilter(nonce, t => ev.push(['d', t]), d => ev.push(['x', d])); return { f, ev, text: () => ev.filter(e => e[0] === 'd').map(e => e[1]).join(''), done: () => ev.filter(e => e[0] === 'x').map(e => e[1]) } }
  const marker = (code, cwd) => `__MPDn1__${code}__${cwd}__END__\n`

  test('strips marker, reports code + cwd, keeps real output', () => {
    const c = collect(); c.f.push('hello\n' + marker(0, '/p/backend'))
    expect(c.text()).toBe('hello\n'); expect(c.done()).toEqual([{ code: 0, cwd: '/p/backend' }])
  })
  test('works when the marker is split at EVERY possible position', () => {
    const full = 'out line\n' + marker(2, '/a__b/c') + 'after\n'
    for (let i = 1; i < full.length; i++) {
      const c = collect(); c.f.push(full.slice(0, i)); c.f.push(full.slice(i))
      expect(c.text()).toBe('out line\nafter\n'); expect(c.done()).toEqual([{ code: 2, cwd: '/a__b/c' }])
    }
  })
  test('output without a trailing newline is not delayed; partial prefix is held back only briefly', () => {
    const c = collect(); c.f.push('progress 10%'); expect(c.text()).toBe('progress 10%')
    c.f.push('__MP'); expect(c.text()).toBe('progress 10%')             // could be the marker start → held
    c.f.push('X rest'); expect(c.text()).toBe('progress 10%__MPX rest') // it was not → released
  })
  test('two commands in one chunk; garbage code from a failed windows expansion still completes', () => {
    const c = collect(); c.f.push(marker(0, '/x') + 'mid\n' + marker(1, '/y'))
    expect(c.done()).toEqual([{ code: 0, cwd: '/x' }, { code: 1, cwd: '/y' }]); expect(c.text()).toBe('mid\n')
    const w = collect(); w.f.push('__MPDn1__%^errorlevel%__%^cd%__END__\r\n')
    expect(w.done()).toEqual([{ code: null, cwd: null }]); expect(w.text()).toBe('')
  })
  test('a foreign nonce is just text', () => {
    const c = collect(); c.f.push('__MPDzzzz__0__/x__END__\n'); expect(c.done()).toEqual([]); expect(c.text()).toContain('__MPDzzzz__')
  })
})

const maybe = process.platform === 'win32' ? describe.skip : describe
maybe('real shell (terminalManager + marker)', () => {
  const run = (lines, waitFor) => new Promise((resolve, reject) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'term-')); fs.mkdirSync(path.join(root, 'sub'))
    const ev = []; const f = new MarkerFilter('rs', t => ev.push(['d', t]), d => ev.push(['x', d]))
    const id = 'sess-' + Math.random()
    terminal.createSession({ id, cwd: root, onData: c => f.push(c), onExit: () => {} })
    const timer = setTimeout(() => { terminal.kill(id); reject(new Error('timeout ' + JSON.stringify(ev))) }, 8000)
    const poll = setInterval(() => { if (ev.filter(e => e[0] === 'x').length >= waitFor) { clearInterval(poll); clearTimeout(timer); terminal.kill(id); resolve({ ev, root }) } }, 20)
    lines.forEach(l => terminal.write(id, wrap(l, 'rs') + '\n'))
  })

  test('exit codes, output, cwd tracking through cd, and no marker text leaks', async () => {
    const { ev, root } = await run(['echo hello', 'false', 'cd sub', 'pwd', 'ls /definitely-not-here'], 5)
    const done = ev.filter(e => e[0] === 'x').map(e => e[1])
    expect(done.map(d => d.code)).toEqual([0, 1, 0, 0, 2])
    expect(fs.realpathSync(done[2].cwd)).toBe(fs.realpathSync(path.join(root, 'sub')))
    const text = ev.filter(e => e[0] === 'd').map(e => e[1]).join('')
    expect(text).toContain('hello'); expect(text).not.toMatch(/__MPD|__END__/)
  }, 15000)

  test('kills a long-running command and respawns a fresh shell (Stop button)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'term-')); const ev = []
    const f = new MarkerFilter('rs', t => ev.push(t), () => ev.push('DONE'))
    const id = 'sess-' + Math.random()
    terminal.createSession({ id, cwd: root, onData: c => f.push(c), onExit: () => {} })
    terminal.write(id, wrap('sleep 30', 'rs') + '\n')
    await new Promise(r => setTimeout(r, 300))
    await terminal.interrupt(id); f.reset()
    terminal.write(id, wrap('echo alive', 'rs') + '\n')
    await new Promise(r => setTimeout(r, 500)); await terminal.kill(id)
    expect(ev.join('')).toMatch(/alive/); expect(ev.join('')).toContain('DONE')
  }, 15000)
})

test('scripts scan: finds root/backend/frontend, priority order, installed flag', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-'))
  const w = (r, o) => { fs.mkdirSync(path.join(root, r), { recursive: true }); fs.writeFileSync(path.join(root, r, 'package.json'), JSON.stringify(o)) }
  w('backend', { name: 'be', scripts: { lint: 'eslint .', test: 'jest', dev: 'nodemon x.js', zzz: 'x' } }); fs.mkdirSync(path.join(root, 'backend/node_modules'))
  w('frontend', { name: 'fe', scripts: { build: 'vite build', dev: 'vite' } })
  const r = await scan(root)
  expect(r.map(x => x.label)).toEqual(['backend', 'frontend'])
  expect(r[0].scripts.map(s => s.name)).toEqual(['dev', 'test', 'lint', 'zzz']); expect(r[0].installed).toBe(true); expect(r[1].installed).toBe(false)
})
