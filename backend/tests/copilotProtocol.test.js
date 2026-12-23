const { parse, observation } = require('../services/copilot/protocol')

describe('copilot protocol', () => {
  test('thought + one tool with args', () => {
    const r = parse('<thought>\nGoal: read it\nNext: read_file\n</thought>\n<tool name="read_file">\npath: backend/app.js\nstart: 5\n</tool>')
    expect(r.thought).toMatch(/Goal: read it/)
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0]).toMatchObject({ name: 'read_file', args: { path: 'backend/app.js', start: '5' } })
    expect(r.text).toBe('')
  })

  test('SEARCH/REPLACE blocks become edits', () => {
    const r = parse('<tool name="edit_file">\npath: a.js\n<<<<<<< SEARCH\nconst a = 1\n=======\nconst a = 2\n>>>>>>> REPLACE\n<<<<<<< SEARCH\nx\n=======\ny\n>>>>>>> REPLACE\n</tool>')
    expect(r.calls[0].edits).toEqual([{ search: 'const a = 1', replace: 'const a = 2' }, { search: 'x', replace: 'y' }])
  })

  test('write_file content after --- (code fence stripped)', () => {
    const r = parse('<tool name="write_file">\npath: x.js\n---\n```js\nmodule.exports = 1\n```\n</tool>')
    expect(r.calls[0].content).toBe('module.exports = 1\n')
  })

  test('missing closing tags are tolerated', () => {
    const r = parse('<thought>checking\n<tool name="find_files">\npattern: *.js')
    expect(r.thought).toBe('checking')
    expect(r.calls[0]).toMatchObject({ name: 'find_files', args: { pattern: '*.js' } })
  })

  test('several tools in one reply', () => {
    const r = parse('<tool name="read_file">\npath: a.js\n</tool>\n<tool name="read_file">\npath: b.js\n</tool>')
    expect(r.calls.map(c => c.args.path)).toEqual(['a.js', 'b.js'])
  })

  test('no tool = final answer; unclosed thought without tools is kept as answer text', () => {
    expect(parse('Done. I changed nothing.').text).toBe('Done. I changed nothing.')
    const r = parse('<thought>hmm\nThe answer is 42')
    expect(r.calls).toHaveLength(0)
    expect(r.text).toMatch(/42/)
  })

  test('malformed tool tag is flagged', () => {
    const r = parse('<tool path: a.js>')
    expect(r.calls).toHaveLength(0)
    expect(r.malformed).toBe(true)
  })

  test('free text body (ask_user) keeps urls and colons', () => {
    const r = parse('<tool name="ask_user">\nWhich db: mongo or sql? See https://x.dev\n</tool>')
    expect(r.calls[0].text).toMatch(/Which db: mongo or sql\? See https:\/\/x\.dev/)
  })

  test('observation format', () => {
    expect(observation([{ name: 'read_file', ok: true, output: 'hi' }])).toBe('<observation tool="read_file" ok="true">\nhi\n</observation>')
  })
})
