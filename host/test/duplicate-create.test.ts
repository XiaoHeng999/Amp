import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'

await test('02.09 duplicate request returns same task and one event', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-duplicate-'))
  try {
    const db = openDatabase(dir)
    const first = createTask(db, 'workspace', 'request', 'Goal')
    assert.deepEqual(createTask(db, 'workspace', 'request', 'Goal'), first)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM task_events').get()?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
