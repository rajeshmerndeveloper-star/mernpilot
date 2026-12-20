// Pure helpers for the "@" picker in chat (no React, unit-tested).
// A mention is "@" at the start or after whitespace, followed by non-space characters up to the caret.
export const activeMention = (text, caret) => {
  const upto = String(text).slice(0, caret)
  const m = upto.match(/(^|\s)@([\w./\\-]*)$/)
  if (!m) return null
  return { start: upto.length - m[2].length - 1, end: caret, query: m[2] }
}
export const applyMention = (text, mention, insert) => {
  const before = text.slice(0, mention.start), after = text.slice(mention.end)
  const add = `@${insert} `
  return { text: before + add + after.replace(/^[\w./\\-]*/, '').replace(/^ /, ''), caret: (before + add).length }
}
