// Tab-completion ("ghost text") for Monaco, backed by POST /api/ai/complete.
// Debounced, cancellable, silent on failure; pauses itself after repeated provider errors.
import api from '../../services/api'

export function registerCompletions(monaco, ref) {
  let failures = 0
  const provider = {
    async provideInlineCompletions(model, position, _ctx, token) {
      const c = ref.current
      if (!c?.enabled || !c.projectId || !c.filePath) return { items: [] }
      await new Promise(r => setTimeout(r, 500))                       // wait for a typing pause
      if (token.isCancellationRequested) return { items: [] }
      const sel = c.getSelection?.()
      if (sel && !sel.isEmpty()) return { items: [] }
      const full = { startLineNumber: 1, startColumn: 1 }
      const prefix = model.getValueInRange({ ...full, endLineNumber: position.lineNumber, endColumn: position.column })
      const suffix = model.getValueInRange({ startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: model.getLineCount(), endColumn: model.getLineMaxColumn(model.getLineCount()) })
      if (prefix.trim().length < 8) return { items: [] }
      const ctrl = new AbortController()
      token.onCancellationRequested(() => ctrl.abort())
      try {
        const { data } = await api.post('/ai/complete', { projectId: c.projectId, filePath: c.filePath, prefix: prefix.slice(-3000), suffix: suffix.slice(0, 1000) }, { signal: ctrl.signal, timeout: 15000 })
        failures = 0
        const text = data?.data?.completion
        if (!text || token.isCancellationRequested) return { items: [] }
        return { items: [{ insertText: text, range: { startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: position.lineNumber, endColumn: position.column } }] }
      } catch (e) {
        if (ctrl.signal.aborted || e?.code === 'ERR_CANCELED' || e?.response?.status === 429) return { items: [] }
        if (++failures >= 4) { failures = 0; c.onPause?.() }
        return { items: [] }
      }
    },
    disposeInlineCompletions() {}, freeInlineCompletions() {}, handleItemDidShow() {},
  }
  const disposables = [monaco.languages.registerInlineCompletionsProvider(['javascript', 'typescript'], provider)]
  return { dispose: () => disposables.forEach(d => d.dispose()) }
}
