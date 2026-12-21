// Run after building Host. --legacy uses the original path-only declaration for the same requests.
import { ToolCatalog } from '../host/dist/src/tools/catalog.js'
const legacy = process.argv.includes('--legacy')
const catalog = new ToolCatalog()
let calls = 0
const execute = async () => { calls++ }
catalog.register({ id: 'file.read', parameters: { path: 'string' }, execute })
const parameters = {
  type: 'object', additionalProperties: false, required: ['path'],
  properties: {
    path: { type: 'string', minLength: 1 },
    startLine: { type: 'integer', minimum: 1 },
    format: { type: 'string', enum: ['plain', 'numbered'] },
    ranges: { type: 'array', minItems: 1, items: {
      type: 'object', additionalProperties: false, required: ['line'],
      properties: { line: { type: 'integer', minimum: 1 } }
    } }
  }
}
if (!legacy) catalog.registerSchema({ id: 'file.range', description: 'Read selected lines.', parameters, execute })
const path = 'main.ts'
const groups = {
  existing: {
    valid: [{ path }, { path: '目录/a.py' }],
    invalid: [{}, { path: false }, { path, extra: 1 }, { path, constructor: 'x' }, { path, toString: 1 }]
  },
  range: {
    valid: [{ path }, { path, startLine: 1 }, { path, format: 'plain' }, { path, ranges: [{ line: 2 }] },
      { path, startLine: 2, format: 'numbered' }],
    invalid: [{ path: '' }, { path, startLine: 0 }, { path, startLine: 1.5 }, { path, startLine: '1' },
      { path, format: 'html' }, { path, ranges: [] }, { path, ranges: [{}] }, { path, ranges: [{ line: 1, extra: 2 }] }]
  }
}
const result = {}
for (const [group, cases] of Object.entries(groups)) {
  const id = group === 'range' && !legacy ? 'file.range' : 'file.read'
  const score = { correct: 0, total: 0, validAccepted: 0, invalidExecuted: 0, misses: [] }
  for (const [kind, inputs] of Object.entries(cases)) {
    for (const input of inputs) {
      const before = calls
      try { await catalog.execute(id, input, () => new Set(), 'local') }
      catch (error) { if (error.message !== 'INVALID_TOOL_ARGUMENT') throw error }
      const count = calls - before
      score.total++
      if (kind === 'valid') score.validAccepted += count
      else score.invalidExecuted += count
      if (count === Number(kind === 'valid')) score.correct++
      else score.misses.push({ kind, input })
    }
  }
  result[group] = score
  if (!legacy && score.correct !== score.total) process.exitCode = 1
}
console.log(JSON.stringify({ legacy, result }, null, 2))
