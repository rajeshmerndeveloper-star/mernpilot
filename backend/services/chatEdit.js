// services/chatEdit.js
// Turns an AI Chat instruction into an actual file change — with a diff the user
// must confirm before anything is written. Same safety model as AI Doctor:
// backup before write, diff before apply, undo available.

const fs = require('fs')
const path = require('path')
const { diffLines } = require('diff')
const gemini = require('./gemini')

const proposeEdit = async ({ instruction, filePath, projectContext }) => {
  if (!fs.existsSync(filePath)) throw new Error('File not found on disk.')
  const originalContent = fs.readFileSync(filePath, 'utf-8')
  const fileName = path.basename(filePath)

  const prompt = `You are MERNPilot AI, editing a developer's own project file based on their chat instruction.

## Project
${projectContext?.projectName || 'Unknown project'}

## File: ${fileName} (${filePath})
\`\`\`javascript
${originalContent.slice(0, 6000)}
\`\`\`

## The developer's instruction (from chat):
"${instruction}"

## Your Task
1. In 1-3 short sentences, explain what change you're making and why.
2. Then output the COMPLETE updated file content with the requested change applied. Keep everything else in the file exactly as-is — don't reformat or rewrite unrelated code.

Respond in EXACTLY this format, nothing outside these markers:

EXPLANATION:
<short explanation here>

UPDATED_FILE:
\`\`\`javascript
<complete updated file content here>
\`\`\``

  const raw = await gemini.completeWithFallback({
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 4096,
    temperature: 0.3,
  })

  const explanationMatch = raw.match(/EXPLANATION:\s*([\s\S]*?)\s*UPDATED_FILE:/)
  const fileMatch = raw.match(/UPDATED_FILE:\s*```(?:javascript|js)?\s*([\s\S]*?)```/)

  if (!fileMatch) {
    return {
      file: fileName, filePath,
      explanation: explanationMatch?.[1]?.trim() || raw,
      originalContent, updatedContent: null, diff: null, canApply: false,
    }
  }

  const updatedContent = fileMatch[1].trim() + '\n'
  const diff = diffLines(originalContent, updatedContent).map(p => ({
    added: !!p.added, removed: !!p.removed, value: p.value,
  }))

  return {
    file: fileName, filePath,
    explanation: explanationMatch?.[1]?.trim() || 'See suggested change below.',
    originalContent, updatedContent, diff,
    canApply: updatedContent !== originalContent,
  }
}

module.exports = { proposeEdit }
