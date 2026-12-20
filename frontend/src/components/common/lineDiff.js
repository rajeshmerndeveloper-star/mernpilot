// Tiny line diff (LCS) for small before/after previews. Returns [{ type: 'same'|'add'|'del', text }].
export function lineDiff(before, after) {
  const a = String(before).split('\n'), b = String(after).split('\n')
  const n = a.length, m = b.length
  if (n * m > 250000) return [...a.map(text => ({ type: 'del', text })), ...b.map(text => ({ type: 'add', text }))]
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out = []
  let i = 0, j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++ }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ type: 'del', text: a[i++] })
    else out.push({ type: 'add', text: b[j++] })
  }
  while (i < n) out.push({ type: 'del', text: a[i++] })
  while (j < m) out.push({ type: 'add', text: b[j++] })
  return out
}
