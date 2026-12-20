const fs = require('fs'), os = require('os'), path = require('path')
const scanner = require('../services/scanner')
const gemini = require('../services/gemini')
const w = (root, rel, txt) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt) }

test('chat context: relevant files, @mentions, conventions and the "do not guess" rule reach the prompt', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'))
  w(root, 'backend/package.json', JSON.stringify({ dependencies: { express: '4' } }))
  w(root, 'backend/utils/response.js', 'exports.ok = (res, c, m, d) => res.status(c).json(d)\n')
  w(root, 'backend/controllers/invoiceController.js', `const { ok } = require('../utils/response')\nexports.listInvoices = async (req, res) => { try { return ok(res, 200, 'x', []) } catch (e) { return ok(res, 500, e.message) } }\n`)
  w(root, 'backend/controllers/userController.js', `exports.listUsers = async () => []\n`)
  const scan = await scanner.scanProjectAsync(root)
  const { messages, relevantFiles } = gemini.buildChatMessages({ message: 'how do invoices get listed? also see @backend/utils/response.js', history: [], projectContext: { projectName: 'x', projectPath: root }, scanResult: { files: scan.files }, currentFile: null })
  const sys = messages[0].content
  expect(sys).toMatch(/Project conventions/)
  expect(sys).toMatch(/response helpers/)
  expect(sys).toMatch(/invoiceController/)
  expect(relevantFiles.map(f => f.name)).toEqual(expect.arrayContaining(['invoiceController.js', 'response.js']))
  expect(sys).toMatch(/not shown, say exactly which file/)
})
