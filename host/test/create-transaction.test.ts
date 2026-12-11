import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'

await test('02.08 failed commit rolls back task, event and receipt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-create-'))
  try {
    const db = openDatabase(dir)
    assert.throws(() => createTask(db, 'workspace', 'request', 'Goal', () => { throw new Error('fail before commit') }), /fail before commit/)
    for (const table of ['tasks', 'task_events', 'command_receipts']) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count, 0)
    }
    const created = createTask(db, 'workspace', 'request', 'Goal')
    assert.equal(typeof created.taskId, 'string')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM task_events').get()?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
