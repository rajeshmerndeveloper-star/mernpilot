// services/termMarker.js — tells the UI when a command FINISHED, with its exit code and folder.
//
// The terminal has no real PTY (see terminalManager.js), so the shell cannot tell us "command done".
// We append one hidden marker command to the SAME line the user typed:
//     <cmd>; printf '__MPD<nonce>__%s__%s__END__\n' "$?" "$PWD"
// and strip the marker from the output stream before it reaches the browser.
// One line (not a second line) on purpose: a program that reads stdin (npx "Ok to proceed?") would otherwise eat the marker.

const crypto = require('crypto')

// Lines we cannot safely append to; those are sent raw (the UI then treats them as "running until Stop").
const canTrack = (cmd) => {
  const c = String(cmd || '').trim()
  if (!c) return false
  if (/\\$/.test(c)) return false                       // line continuation
  if (/(^|[^&])&\s*$/.test(c)) return false             // background job: "cmd &"
  if (/(&&|\|\||\|)\s*$/.test(c)) return false          // operator waiting for the next line
  if (/<<-?\s*['"]?\w+/.test(c)) return false           // heredoc
  if (/(^|\s)#/.test(c)) return false                   // a comment would swallow the marker
  const noEsc = c.replace(/\\./g, '')
  if ((noEsc.match(/"/g) || []).length % 2) return false // unbalanced quotes
  if ((noEsc.match(/'/g) || []).length % 2) return false
  return true
}

const newNonce = () => crypto.randomBytes(4).toString('hex')

const wrap = (cmd, nonce, platform = process.platform) => {
  const c = String(cmd).trim().replace(/;+\s*$/, '')
  if (!canTrack(c)) return null
  if (platform === 'win32') {
    // %^var% is expanded when `call` re-parses the line, i.e. AFTER the command ran (cmd expands %var% at parse time otherwise)
    return `${c} & call echo __MPD${nonce}__%^errorlevel%__%^cd%__END__`
  }
  return `${c}; printf '__MPD${nonce}__%s__%s__END__\\n' "$?" "$PWD"`
}

// Streaming filter: handles a marker split across any number of chunks, and never delays normal output
// (except a trailing fragment that could still turn into the marker prefix).
class MarkerFilter {
  constructor(nonce, onData, onDone) {
    this.mark = `__MPD${nonce}__`
    this.onData = onData
    this.onDone = onDone
    this.buf = ''
    this.skipNl = false          // the newline that ends the marker line may arrive in the next chunk
  }

  _stripNl() {
    if (!this.skipNl) return true
    if (this.buf.startsWith('\r\n')) { this.buf = this.buf.slice(2); this.skipNl = false }
    else if (this.buf.startsWith('\n')) { this.buf = this.buf.slice(1); this.skipNl = false }
    else if (this.buf === '\r') return false          // wait for the '\n'
    else if (this.buf.length) this.skipNl = false
    return true
  }

  push(chunk) {
    this.buf += chunk
    let out = ''
    for (;;) {
      if (!this._stripNl()) break
      const i = this.buf.indexOf(this.mark)
      if (i === -1) {
        // keep only a suffix that might be the beginning of the marker
        let keep = 0
        for (let n = Math.min(this.mark.length - 1, this.buf.length); n > 0; n--) {
          if (this.mark.startsWith(this.buf.slice(-n))) { keep = n; break }
        }
        out += this.buf.slice(0, this.buf.length - keep)
        this.buf = this.buf.slice(this.buf.length - keep)
        break
      }
      const rest = this.buf.slice(i + this.mark.length)
      const end = rest.indexOf('__END__')
      if (end === -1) {                       // marker started but not finished yet
        out += this.buf.slice(0, i)
        this.buf = this.buf.slice(i)
        if (this.buf.length > 4096) { out += this.buf; this.buf = '' } // never swallow output forever
        break
      }
      out += this.buf.slice(0, i)
      const payload = rest.slice(0, end)
      const sep = payload.indexOf('__')
      const codeStr = sep === -1 ? payload : payload.slice(0, sep)
      const cwd = sep === -1 ? null : payload.slice(sep + 2)
      const code = /^\d+$/.test(codeStr.trim()) ? parseInt(codeStr, 10) : null
      this.buf = rest.slice(end + 7)
      this.skipNl = true
      if (out) { this.onData(out); out = '' }
      this.onDone({ code, cwd: cwd && !cwd.includes('%') ? cwd : null })
    }
    if (out) this.onData(out)
  }

  reset() { this.buf = ''; this.skipNl = false }
}

module.exports = { canTrack, wrap, newNonce, MarkerFilter }
