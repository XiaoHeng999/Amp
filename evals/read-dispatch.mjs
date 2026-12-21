// Exercises the Pi adapter directly, including inputs normally caught by the SDK.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask, getEvents } from '../host/dist/src/tasks/task-service.js'
import { startRun, cancelTask } from '../host/dist/src/tasks/resume-service.js'
import { piReadTool } from '../host/dist/src/pi-tools.js'
import { proposalCheck } from '../host/dist/src/tasks/proposal-check.js'

const dir = mkdtempSync(join(tmpdir(), 'amp-dispatch-'))
const db = openDatabase(dir)
try {
  const path = 'spec.txt'
  const text = '训练配置\r\n末行'
  writeFileSync(join(dir, path), text)
  const { taskId } = createTask(db, dir, 'read', '读取样例')
  const { runId } = startRun(db, dir, taskId, 'model')
  const gate = proposalCheck(db, taskId, runId, {
    inputs: [path], target: 'out.txt', maxAttempts: 1, check: async () => ({ passed: true })
  })
  const read = piReadTool(db, dir, taskId, runId)
  const gated = piReadTool(db, dir, taskId, runId, gate)
  const events = () => getEvents(db, dir, taskId, 0).filter(e => e.kind === 'tool.read')
  const scores = []
  async function probe(name, tool, input, expected, signal) {
    const before = events().length
    let actual
    try {
      const result = await tool.execute(name, input, signal)
      actual = result.details.runId === runId && result.details.path === path &&
        result.content[0].text === (tool === gated ? JSON.stringify({path,text,endsWithNewline:false}) : text)
        ? 'READ' : 'WRONG_RESULT'
    } catch (error) { actual = error.message }
    const reads = events().length - before
    const passed = actual === expected && reads === Number(expected === 'READ')
    scores.push({ name, expected, actual, reads, passed })
  }
  await probe('plain', read, {path}, 'READ')
  await probe('wrong-type', read, {path: 1}, 'INVALID_TOOL_ARGUMENT')
  await probe('missing', read, {}, 'INVALID_TOOL_ARGUMENT')
  await probe('extra', read, {path, taskId: 'other'}, 'INVALID_TOOL_ARGUMENT')
  await probe('inherited', read, Object.create({path}), 'INVALID_TOOL_ARGUMENT')
  await probe('aborted', read, {path}, 'RUN_NOT_ACTIVE', AbortSignal.abort())
  await probe('other-workspace', piReadTool(db, dir + '-other', taskId, runId), {path}, 'RUN_NOT_ACTIVE')
  await probe('other-task', piReadTool(db, dir, 'other', runId), {path}, 'RUN_NOT_ACTIVE')
  await probe('unlisted', gated, {path: 'other.txt'}, 'NOT_A_PENDING_INPUT')
  await probe('required', gated, {path}, 'READ')
  await probe('consumed', gated, {path}, 'NOT_A_PENDING_INPUT')
  cancelTask(db, dir, taskId)
  await probe('cancelled', read, {path}, 'RUN_NOT_ACTIVE')
  const passed = scores.filter(s => s.passed).length
  console.log(JSON.stringify({ passed, total: scores.length, scores }, null, 2))
  if (passed !== scores.length) process.exitCode = 1
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
