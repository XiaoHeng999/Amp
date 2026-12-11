import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getTask } from '../src/tasks/task-service.js'

await test('02.11 task is visible only in its workspace', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-query-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'request', 'Goal')
    assert.equal(getTask(db, 'one', taskId)?.goal, 'Goal')
    assert.equal(getTask(db, 'two', taskId), null)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
