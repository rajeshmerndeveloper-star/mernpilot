// Real terminal emulation (xterm headless) — verifies what the user would actually SEE and where the cursor ends up.
import test from 'node:test'
import assert from 'node:assert/strict'
import pkg from '@xterm/headless'
import { LineEditor } from './lineEditor.js'
import { relCwd, extractLocalUrls, detectError, stripAnsi, promptFor, scriptCommand, fmtMs } from './termUtil.js'
const { Terminal } = pkg

const PROMPT = { text: 'ab ❯ ', width: 5 }   // 5 visible cells

const make = (cols = 20, history = []) => {
  const term = new Terminal({ cols, rows: 12, allowProposedApi: true, scrollback: 100 })
  const ed = new LineEditor({ cols, history })
  ed.setPrompt(PROMPT.text, PROMPT.width)
  const write = (s) => new Promise(r => term.write(s, r))
  const api = {
    term, ed, write,
    async boot() { await write(ed.start()) },
    async send(...keys) { const events = []; for (const k of keys) { const r = ed.input(k); await write(r.out); if (r.event) events.push(r.event) } return events },
    async type(text) { return api.send(text) },
    // trimEnd: '\b \b' leaves written spaces which a user cannot see
    screen() { const b = term.buffer.active; const lines = []; for (let y = 0; y < b.length; y++) lines.push(b.getLine(y).translateToString(true).trimEnd()); while (lines.length && !lines.at(-1)) lines.pop(); return lines },
    cursor() { const b = term.buffer.active; return { x: b.cursorX, y: b.cursorY } },
    visibleLine() { return api.screen().join('') },
  }
  return api
}
const K = { left: '\x1b[D', right: '\x1b[C', up: '\x1b[A', down: '\x1b[B', home: '\x1b[H', end: '\x1b[F', del: '\x1b[3~', bs: '\x7f', enter: '\r', ctrlLeft: '\x1b[1;5D', ctrlRight: '\x1b[1;5C' }

test('typing and backspace on one row', async () => {
  const t = make(); await t.boot()
  await t.type('hello'); assert.equal(t.screen()[0], 'ab ❯ hello'); assert.deepEqual(t.cursor(), { x: 10, y: 0 })
  await t.send(K.bs, K.bs); assert.equal(t.screen()[0], 'ab ❯ hel'); assert.equal(t.ed.value, 'hel')
})

test('cursor movement edits in the middle (left/right/home/end/delete)', async () => {
  const t = make(); await t.boot()
  await t.type('hello'); await t.send(K.left, K.left, K.left)
  await t.type('X'); assert.equal(t.screen()[0], 'ab ❯ heXllo'); assert.deepEqual(t.cursor(), { x: 8, y: 0 })
  await t.send(K.home); assert.deepEqual(t.cursor(), { x: 5, y: 0 })
  await t.send(K.del); assert.equal(t.screen()[0], 'ab ❯ eXllo')
  await t.send(K.end); await t.type('!'); assert.equal(t.screen()[0], 'ab ❯ eXllo!')
})

test('Ctrl+U, Ctrl+K, Ctrl+W, Ctrl+A/E and word jumps', async () => {
  const t = make(40); await t.boot()
  await t.type('git commit -m fix'); await t.send('\x17'); assert.equal(t.ed.value, 'git commit -m ')
  await t.send(K.ctrlLeft); assert.equal(t.cursor().x, 5 + 11)          // before "-m"
  await t.send('\x0b'); assert.equal(t.ed.value, 'git commit '); assert.equal(t.screen()[0], 'ab ❯ git commit')
  await t.send('\x15'); assert.equal(t.screen()[0], 'ab ❯')
  await t.type('one two'); await t.send('\x01'); assert.equal(t.cursor().x, 5); await t.send('\x05'); assert.equal(t.cursor().x, 12)
})

test('history: up/down, draft is restored, duplicates are not repeated', async () => {
  const t = make(40); await t.boot()
  await t.type('first'); let ev = await t.send(K.enter); assert.equal(ev[0].line, 'first')
  await t.boot(); await t.type('second'); await t.send(K.enter)
  await t.boot(); await t.type('dra')
  await t.send(K.up); assert.equal(t.ed.value, 'second'); await t.send(K.up); assert.equal(t.ed.value, 'first'); await t.send(K.up); assert.equal(t.ed.value, 'first')
  await t.send(K.down); assert.equal(t.ed.value, 'second'); await t.send(K.down); assert.equal(t.ed.value, 'dra')
  assert.equal(t.screen().at(-1), 'ab ❯ dra')
  await t.type('x'); await t.send(K.enter); await t.boot(); await t.type('dra'+'x'); await t.send(K.enter)
  assert.deepEqual(t.ed.history, ['first', 'second', 'drax'])
})

test('long line wraps over several rows; editing in the middle redraws correctly', async () => {
  const t = make(20); await t.boot()
  const text = 'abcdefghijklmnopqrstuvwxyz0123456789'          // 36 chars + prompt 5 = 41 cells → 3 rows
  await t.type(text)
  assert.equal(t.visibleLine().replace(/\s/g, ''), ('ab❯ ' + text).replace(/\s/g, ''))
  assert.deepEqual(t.cursor(), { x: 41 % 20, y: 2 })
  await t.send(K.home); assert.deepEqual(t.cursor(), { x: 5, y: 0 })
  await t.type('>>'); assert.equal(t.ed.value, '>>' + text)
  assert.equal(t.screen().join('').replace(/\s/g, ''), ('ab❯ >>' + text).replace(/\s/g, ''))
  assert.deepEqual(t.cursor(), { x: 7, y: 0 })
  await t.send(K.end); assert.deepEqual(t.cursor(), { x: 43 % 20, y: 2 })
  await t.send(K.bs, K.bs, K.bs); assert.equal(t.screen().join('').replace(/\s/g, ''), ('ab❯ >>' + text.slice(0, -3)).replace(/\s/g, ''))
})

test('line that EXACTLY fills the row: cursor row is right and backspace works', async () => {
  const t = make(20); await t.boot()
  await t.type('x'.repeat(15))                                  // 5 + 15 = 20 = full row
  assert.equal(t.screen()[0], 'ab ❯ ' + 'x'.repeat(15)); assert.deepEqual(t.cursor(), { x: 0, y: 1 })
  await t.type('y'); assert.deepEqual(t.cursor(), { x: 1, y: 1 }); assert.equal(t.screen()[1], 'y')
  await t.send(K.bs, K.bs); assert.equal(t.ed.value, 'x'.repeat(14)); assert.equal(t.screen().join('|'), 'ab ❯ ' + 'x'.repeat(14))
  assert.deepEqual(t.cursor(), { x: 19, y: 0 })
})

test('submit moves to a fresh line; Enter in the middle submits the whole line', async () => {
  const t = make(30); await t.boot()
  await t.type('echo hi'); await t.send(K.left, K.left)
  const ev = await t.send(K.enter)
  assert.equal(ev[0].line, 'echo hi'); assert.deepEqual(t.cursor(), { x: 0, y: 1 }); assert.equal(t.ed.value, '')
})

test('Ctrl+C / Ctrl+L / Ctrl+D events; cancelLine abandons the line', async () => {
  const t = make(); await t.boot(); await t.type('abc')
  assert.deepEqual((await t.send('\x03'))[0], { type: 'interrupt' })
  await t.write(t.ed.cancelLine()); assert.equal(t.screen()[0], 'ab ❯ abc^C'); assert.equal(t.ed.value, '')
  assert.deepEqual((await t.send('\x0c'))[0], { type: 'clear' }); assert.deepEqual((await t.send('\x04'))[0], { type: 'eof' })
})

test('paste: single line inserts at the cursor; multi-line becomes an event; control junk and F-keys are ignored', async () => {
  const t = make(40); await t.boot(); await t.type('ac'); await t.send(K.left)
  await t.send('b-pasted'); assert.equal(t.ed.value, 'ab-pastedc')
  const ev = await t.send('npm i\r\nnpm run dev\r\n'); assert.deepEqual(ev[0], { type: 'paste', lines: ['npm i', 'npm run dev'] })
  assert.equal(t.ed.value, 'ab-pastedc')                                  // untouched until the UI decides
  await t.send('\x1bOP', '\x1b[15~', '\x1b[5~'); assert.equal(t.ed.value, 'ab-pastedc')
  const one = await t.send('ls -la\n'); assert.equal(one.length, 0); assert.equal(t.ed.value, 'ab-pastedls -lac')   // inserted at the cursor, which was before the final 'c'
})

test('stdin mode (a program is reading): append/backspace only, no history, no cursor tricks', async () => {
  const t = make(40); await t.write('Ok to proceed? (y) ')
  t.ed.setPrompt('', 0, { mode: 'stdin', record: false }); t.ed.clearBuffer()
  await t.type('yes'); assert.equal(t.screen()[0], 'Ok to proceed? (y) yes')
  await t.send(K.left, K.up, K.home); assert.equal(t.ed.value, 'yes')
  await t.send(K.bs); assert.equal(t.screen()[0], 'Ok to proceed? (y) ye')
  const ev = await t.send(K.enter); assert.equal(ev[0].line, 'ye'); assert.deepEqual(t.ed.history, [])
})

test('termUtil', () => {
  assert.equal(relCwd('/p/shop', '/p/shop', 'shop'), 'shop'); assert.equal(relCwd('/p/shop', '/p/shop/backend/src'), 'backend/src')
  assert.equal(relCwd('C:\\Work\\Shop', 'c:\\work\\shop\\frontend'), 'frontend'); assert.equal(relCwd('/p/shop', '/etc/nginx/conf.d'), '…/nginx/conf.d')
  assert.equal(relCwd('/p', null, 'fallback'), 'fallback')
  assert.deepEqual(extractLocalUrls(stripAnsi('  \x1b[32m➜\x1b[39m  Local:   http://localhost:\x1b[1m5173\x1b[22m/\n Network: http://0.0.0.0:5173/ Listening on http://127.0.0.1:5000.')), ['http://localhost:5173/', 'http://localhost:5173/', 'http://127.0.0.1:5000'].filter((v, i, a) => a.indexOf(v) === i))
  assert.ok(detectError('node:internal\nError: Cannot find module \'x\'\n')); assert.equal(detectError('Compiled OK, 0 errors'), null)
  assert.equal(scriptCommand('backend', 'dev'), 'cd "backend" && npm run dev'); assert.equal(scriptCommand('', 'build:prod'), 'npm run build:prod'); assert.equal(scriptCommand('', 'a; rm -rf /'), null)
  assert.equal(fmtMs(450), '450ms'); assert.equal(fmtMs(3200), '3.2s'); assert.equal(fmtMs(125000), '2m 5s')
  assert.deepEqual(promptFor({ label: 'backend' }).width, 10)
})
