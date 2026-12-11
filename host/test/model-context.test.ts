import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { buildModelContext } from '../src/tasks/model-context.js'

await test('05.03 model context includes step goal and confirmed checkpoint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-context-'))
  const db = openDatabase(dir)
  try {
    const task = createTask(db, dir, 'context-1', '写一份说明')
    const run = startRun(db, dir, task.taskId, 'model')
    db.prepare("UPDATE steps SET checkpoint = 'source_read', output = '已确认样例内容' WHERE id = ?").run(run.stepId)
    const context = buildModelContext(db, dir, run.runId)
    assert.match(context, /本步骤目标：写一份说明/)
    assert.match(context, /检查点：source_read/)
    assert.match(context, /已确认样例内容/)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
