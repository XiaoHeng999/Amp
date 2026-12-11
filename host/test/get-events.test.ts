import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'

await test('02.12 cursor returns only later events', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-events-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'request', 'Goal')
    db.prepare('INSERT INTO task_events (task_id, seq, kind, text) VALUES (?, 2, ?, ?)').run(taskId, 'updated', 'Later')
    assert.deepEqual(getEvents(db, 'one', taskId, 1)?.map(event => event.seq), [2])
    assert.equal(getEvents(db, 'two', taskId, 0), null)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
