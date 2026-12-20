// lineEditor.js — a small readline for a terminal that has no PTY.
// Pure JS (no DOM): every method returns the exact string to write to xterm, so it is testable headlessly.
//
// Modes
//   shell : full editing — cursor keys, Home/End, word moves, Ctrl+U/K/W, history, wrapped long lines
//   stdin : a program is already running and reads input (e.g. "Ok to proceed? (y)") → append / backspace only
//
// Terminal geometry assumption: when start()/redraw run, the cursor is at column 0 of the prompt's first row.

const WS = /\s/

export class LineEditor {
  constructor({ cols = 80, history = [], maxHistory = 300 } = {}) {
    this.cols = Math.max(10, cols | 0)
    this.maxHistory = maxHistory
    this.history = history.slice(-maxHistory)
    this.promptText = ''
    this.promptWidth = 0
    this.mode = 'shell'
    this.record = true
    this.buf = ''
    this.cur = 0
    this.hi = -1          // index while browsing history, -1 = editing the live line
    this.draft = ''
    this.row = 0          // terminal cursor row, relative to the prompt's first row
  }

  setPrompt(text, width, { mode = 'shell', record = true } = {}) {
    this.promptText = text; this.promptWidth = width; this.mode = mode; this.record = record
  }
  setCols(n) { this.cols = Math.max(10, n | 0) }
  get value() { return this.buf }
  isEmpty() { return this.buf.length === 0 }
  clearBuffer() { this.buf = ''; this.cur = 0; this.hi = -1; this.draft = ''; this.row = 0 }

  // Draw prompt + current buffer at the cursor (use after printing a newline)
  start() { this.row = 0; return this._draw(false) }

  _draw(redraw = true) {
    let out = ''
    if (redraw) {
      if (this.row > 0) out += `\x1b[${this.row}A`
      out += '\r\x1b[J'
    }
    out += this.promptText + this.buf
    const endOff = this.promptWidth + this.buf.length
    // a line that exactly fills the row leaves xterm in "pending wrap": force the wrap so the cursor row is well defined
    if (endOff > 0 && endOff % this.cols === 0) out += ' \r'
    const endRow = Math.floor(endOff / this.cols)
    const tOff = this.promptWidth + this.cur
    const tRow = Math.floor(tOff / this.cols), tCol = tOff % this.cols
    if (endRow > tRow) out += `\x1b[${endRow - tRow}A`
    out += `\x1b[${tCol + 1}G`
    this.row = tRow
    return out
  }

  // ── editing primitives (each returns terminal output) ──────────
  insert(text) {
    const clean = String(text).replace(/[\x00-\x1f\x7f]/g, '')
    if (!clean) return ''
    if (this.mode === 'stdin') { this.buf += clean; this.cur = this.buf.length; return clean }
    const atEnd = this.cur === this.buf.length
    const oldEnd = this.promptWidth + this.buf.length
    this.buf = this.buf.slice(0, this.cur) + clean + this.buf.slice(this.cur)
    this.cur += clean.length
    this.hi = -1
    const newEnd = this.promptWidth + this.buf.length
    if (atEnd && newEnd % this.cols !== 0 && Math.floor(newEnd / this.cols) === Math.floor(oldEnd / this.cols)) {
      this.row = Math.floor(newEnd / this.cols)
      return clean                                     // fast path: plain append on the same row
    }
    return this._draw()
  }

  backspace() {
    if (this.mode === 'stdin') {
      if (!this.buf.length) return ''
      this.buf = this.buf.slice(0, -1); this.cur = this.buf.length
      return '\b \b'
    }
    if (this.cur === 0) return ''
    const atEnd = this.cur === this.buf.length
    this.buf = this.buf.slice(0, this.cur - 1) + this.buf.slice(this.cur)
    this.cur--
    this.hi = -1
    if (atEnd && (this.promptWidth + this.buf.length + 1) % this.cols !== 0) return '\b \b'
    return this._draw()
  }

  _set(buf, cur) { this.buf = buf; this.cur = cur; return this._draw() }
  del() { return this.cur >= this.buf.length || this.mode === 'stdin' ? '' : this._set(this.buf.slice(0, this.cur) + this.buf.slice(this.cur + 1), this.cur) }
  _move(to) { to = Math.max(0, Math.min(this.buf.length, to)); if (to === this.cur || this.mode === 'stdin') return ''; this.cur = to; return this._draw() }
  left() { return this._move(this.cur - 1) }
  right() { return this._move(this.cur + 1) }
  home() { return this._move(0) }
  end() { return this._move(this.buf.length) }
  _wordLeft() { let i = this.cur; while (i > 0 && WS.test(this.buf[i - 1])) i--; while (i > 0 && !WS.test(this.buf[i - 1])) i--; return i }
  _wordRight() { let i = this.cur; while (i < this.buf.length && WS.test(this.buf[i])) i++; while (i < this.buf.length && !WS.test(this.buf[i])) i++; return i }
  wordLeft() { return this._move(this._wordLeft()) }
  wordRight() { return this._move(this._wordRight()) }
  killToStart() { return this.mode === 'stdin' || this.cur === 0 ? '' : this._set(this.buf.slice(this.cur), 0) }
  killToEnd() { return this.mode === 'stdin' || this.cur >= this.buf.length ? '' : this._set(this.buf.slice(0, this.cur), this.cur) }
  killWord() { if (this.mode === 'stdin' || this.cur === 0) return ''; const i = this._wordLeft(); return this._set(this.buf.slice(0, i) + this.buf.slice(this.cur), i) }

  historyPrev() {
    if (this.mode === 'stdin' || !this.history.length) return ''
    if (this.hi === -1) { this.draft = this.buf; this.hi = this.history.length - 1 } else this.hi = Math.max(0, this.hi - 1)
    return this._set(this.history[this.hi], this.history[this.hi].length)
  }
  historyNext() {
    if (this.mode === 'stdin' || this.hi === -1) return ''
    this.hi++
    const text = this.hi >= this.history.length ? (this.hi = -1, this.draft) : this.history[this.hi]
    return this._set(text, text.length)
  }

  // ── events ─────────────────────────────────────────────────────
  _submit() {
    this.cur = this.buf.length
    const out = this._draw() + '\r\n'
    const line = this.buf
    if (this.record && this.mode === 'shell' && line.trim() && this.history[this.history.length - 1] !== line) {
      this.history.push(line)
      if (this.history.length > this.maxHistory) this.history.shift()
    }
    this.clearBuffer()
    return { out, event: { type: 'submit', line } }
  }

  // Ctrl+C at an idle prompt: abandon the line
  cancelLine() {
    this.cur = this.buf.length
    const out = this._draw() + '\x1b[2m^C\x1b[0m\r\n'
    this.clearBuffer()
    return out
  }

  _escape(seq) {
    switch (seq) {
      case '\x1b[A': case '\x1bOA': return this.historyPrev()
      case '\x1b[B': case '\x1bOB': return this.historyNext()
      case '\x1b[C': case '\x1bOC': return this.right()
      case '\x1b[D': case '\x1bOD': return this.left()
      case '\x1b[H': case '\x1bOH': case '\x1b[1~': case '\x1b[7~': return this.home()
      case '\x1b[F': case '\x1bOF': case '\x1b[4~': case '\x1b[8~': return this.end()
      case '\x1b[3~': return this.del()
      case '\x1b[1;5C': case '\x1b[1;3C': case '\x1b[5C': case '\x1bf': return this.wordRight()
      case '\x1b[1;5D': case '\x1b[1;3D': case '\x1b[5D': case '\x1bb': return this.wordLeft()
      case '\x1b\x7f': return this.killWord()
      default: return ''                                // F-keys, PageUp, etc.: ignored, never inserted
    }
  }

  _key(ch) {
    switch (ch) {
      case '\x01': return { out: this.home() }
      case '\x05': return { out: this.end() }
      case '\x02': return { out: this.left() }
      case '\x06': return { out: this.right() }
      case '\x03': return { out: '', event: { type: 'interrupt' } }
      case '\x04': return this.buf.length ? { out: this.del() } : { out: '', event: { type: 'eof' } }
      case '\x0b': return { out: this.killToEnd() }
      case '\x0c': return { out: '', event: { type: 'clear' } }
      case '\x15': return { out: this.killToStart() }
      case '\x17': return { out: this.killWord() }
      case '\x7f': case '\b': return { out: this.backspace() }
      case '\r': case '\n': return this._submit()
      case '\t': return { out: '' }
      default: return ch >= ' ' ? { out: this.insert(ch) } : { out: '' }
    }
  }

  // Entry point for xterm's onData. Returns { out, event? }
  input(data) {
    if (data.startsWith('\x1b')) return { out: this._escape(data) }
    if (data.length > 1 && /[\r\n]/.test(data)) {           // multi-line paste
      const lines = data.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').map(l => l.replace(/[\x00-\x1f\x7f]/g, ''))
      if (lines.length <= 1) return { out: this.insert(lines[0] || '') }
      return { out: '', event: { type: 'paste', lines } }
    }
    if (data.length > 1 && !/[\x00-\x1f\x7f]/.test(data)) return { out: this.insert(data) } // single-line paste
    let out = ''
    for (const ch of data) {
      const r = this._key(ch)
      out += r.out || ''
      if (r.event) return { out, event: r.event }
    }
    return { out }
  }
}
