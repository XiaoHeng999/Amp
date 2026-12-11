import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { scheduleTrigger, getTrigger } from '../src/tasks/scheduler.js'

await test('07.12 scheduled trigger retains timezone, instant and reason after restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-schedule-'))
  let db = openDatabase(root)
  try {
    const task = createTask(db, root, 'schedule-task', '计划')
    const trigger = scheduleTrigger(db, root, task.taskId, 'Asia/Shanghai', '2027-01-01T01:00:00.000Z', 'daily review')
    db.close()
    db = openDatabase(root)
    assert.deepEqual(getTrigger(db, root, trigger.id), trigger)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
