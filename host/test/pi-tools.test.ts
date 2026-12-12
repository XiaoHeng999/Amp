import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun, cancelTask } from '../src/tasks/resume-service.js'
import { piReadTool, piProposeTool } from '../src/pi-tools.js'
import { getAction } from '../src/tools/actions.js'
import { readFileSync } from 'node:fs'

await test('05.04 Pi read delegates to Host and records the same Run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-read-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), '样例内容\n')
    const task = createTask(db, dir, 'read-1', '读取样例')
    const run = startRun(db, dir, task.taskId, 'model')
    const result = await piReadTool(db, dir, task.taskId, run.runId).execute('call-1', { path: 'source.txt' })
    assert.equal(result.content[0]?.type, 'text')
    assert.deepEqual(result.details, { runId: run.runId, path: 'source.txt' })
    assert.match(getEvents(db, dir, task.taskId, 0)?.find(event => event.kind === 'tool.read')?.text ?? '', new RegExp(run.runId))
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('05.05 Pi proposal creates a pending action without changing the target', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-propose-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), '原内容\n')
    const task = createTask(db, dir, 'propose-1', '修改样例')
    const run = startRun(db, dir, task.taskId, 'model')
    const result = await piProposeTool(db, dir, run.runId, 'owner').execute('call-2', { path: 'source.txt', content: '新内容\n' })
    const detail = result.details as { actionId: string }
    assert.equal(getAction(db, dir, detail.actionId)?.status, 'pending')
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), '原内容\n')
    assert.equal(result.terminate, true)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('read tool refuses access after task cancellation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-read-cancel-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), 'private')
    const task = createTask(db, dir, 'cancel-read', 'read')
    const run = startRun(db, dir, task.taskId, 'model')
    const tool = piReadTool(db, dir, task.taskId, run.runId)
    cancelTask(db, dir, task.taskId)
    assert.throws(() => tool.execute('late', { path: 'source.txt' }), /RUN_NOT_ACTIVE/)
    assert.equal(getEvents(db, dir, task.taskId, 0)?.some(event => event.kind === 'tool.read'), false)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
