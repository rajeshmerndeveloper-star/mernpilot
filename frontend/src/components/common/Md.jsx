// Safe mini-markdown: escape first, then format. Used by Task Mode and Learn Mode.
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')

export default function Md({ text }) {
  if (!text) return null
  const parts = text.split(/```[\w-]*\n?/)
  const html = parts.map((p, i) => {
    if (i % 2 === 1) return `<pre>${esc(p.trim())}</pre>`
    return p.split('\n').map(l => {
      if (/^##\s/.test(l)) return `<h4>${inline(l.replace(/^##\s+/, ''))}</h4>`
      if (/^\s*\d+[.)]\s/.test(l)) return `<li class="n">${inline(l.replace(/^\s*\d+[.)]\s+/, ''))}</li>`
      if (/^\s*[-*]\s/.test(l)) return `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`
      return l.trim() ? `<p>${inline(l)}</p>` : ''
    }).join('')
  }).join('')
  return <div className="tm-md" dangerouslySetInnerHTML={{ __html: html }} />
}
