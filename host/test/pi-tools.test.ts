import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { piReadTool } from '../src/pi-tools.js'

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
