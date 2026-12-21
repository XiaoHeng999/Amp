// Fixed direct calls exercise the Host boundary independently of model sampling.
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask } from '../host/dist/src/tasks/task-service.js'
import { startRun, cancelTask, replyToQuestion } from '../host/dist/src/tasks/resume-service.js'
import { piProposeTool, piQuestionTool } from '../host/dist/src/pi-tools.js'

const mode = process.argv[2]
if (!['proposal', 'question'].includes(mode)) throw Error('Expected proposal or question')
const proposal = mode === 'proposal'
const path = 'source.txt'
const valid = proposal ? { path, content: 'candidate' } : { question: '学习率是多少？' }
const probes = [
  ['normal', valid, 'waiting'],
  ['missing', {}, 'INVALID_TOOL_ARGUMENT'],
  ['wrong-type', proposal ? { path, content: 1 } : { question: 1 }, 'INVALID_TOOL_ARGUMENT'],
  ['extra', { ...valid, actor: 'other' }, 'INVALID_TOOL_ARGUMENT'],
  ['inherited', Object.create(valid), 'INVALID_TOOL_ARGUMENT'],
  ['aborted', valid, 'RUN_NOT_ACTIVE'],
  ['cancelled', valid, 'RUN_NOT_ACTIVE'],
  ['foreign', valid, 'RUN_NOT_ACTIVE'],
  ['duplicate', valid, 'RUN_NOT_ACTIVE'],
  ['reopen', valid, 'RUN_NOT_ACTIVE'],
]
if (!proposal) probes.push(['empty', {question:' '}, 'INVALID_QUESTION'], ['resume', valid, 'reused'])
const scores = []
for (const [name, input, expected] of probes) {
  const dir = mkdtempSync(join(tmpdir(), 'amp-wait-'))
  let db = openDatabase(dir)
  try {
    writeFileSync(join(dir, path), 'original')
    const { taskId } = createTask(db, dir, 'test', 'test')
    let { runId } = startRun(db, dir, taskId, 'model')
    const tool = () => proposal ? piProposeTool(db, name === 'foreign' ? dir + '-other' : dir, runId, 'owner')
      : piQuestionTool(db, name === 'foreign' ? dir + '-other' : dir, runId)
    const existing = ['duplicate','reopen','resume'].includes(name)
    if (existing) {
      const first = await tool().execute('first', valid)
      if (name === 'resume') runId = replyToQuestion(db,dir,'reply',first.details.questionId,'0.001').runId
      if (name === 'reopen') { db.close(); db = openDatabase(dir) }
    }
    if (name === 'cancelled') cancelTask(db, dir, taskId)
    let actual
    try {
      const instance = tool()
      const result = await instance.execute('probe', input, name === 'aborted' ? AbortSignal.abort() : undefined)
      actual = instance.replay !== 'never' || instance.executionMode !== 'sequential' ? 'wrong-policy'
        : result.terminate ? 'waiting'
        : result.details.reused && result.content[0].text.includes('0.001') ? 'reused' : 'unexpected'
    } catch (error) { actual = error.code ?? error.message }
    const rows = db.prepare(proposal ? 'SELECT status FROM actions' : 'SELECT status FROM questions').all()
    const unchanged = readFileSync(join(dir,path),'utf8') === 'original'
    const expectedCount = Number(existing || expected === 'waiting')
    const expectedStatus = proposal ? 'pending' : name === 'resume' ? 'consumed' : 'open'
    const passed = actual === expected && unchanged && rows.length === expectedCount && rows.every(r => r.status === expectedStatus)
    scores.push({ name, expected, actual, records: rows.length, unchanged, passed })
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
}
const passed = scores.filter(s => s.passed).length
console.log(JSON.stringify({ mode, passed, total: scores.length, scores }, null, 2))
if (passed !== scores.length) process.exitCode = 1
