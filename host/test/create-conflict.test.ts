import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, TaskConflictError } from '../src/tasks/task-service.js'

await test('02.10 changed goal with reused request ID conflicts without mutation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-conflict-'))
  try {
    const db = openDatabase(dir)
    const first = createTask(db, 'workspace', 'request', 'Original')
    assert.throws(() => createTask(db, 'workspace', 'request', 'Changed'), TaskConflictError)
    assert.equal(db.prepare('SELECT goal FROM tasks WHERE id = ?').get(first.taskId)?.goal, 'Original')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
