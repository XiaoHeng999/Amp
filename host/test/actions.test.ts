import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { getAction, proposeAction } from '../src/tools/actions.js'

await test('04.06 action binds target and exact original and proposed snapshots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-action-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new\n'), 'alice', new Date(Date.now() + 60000).toISOString())
    const found = getAction(db, dir, action.id)
    assert.equal(found?.target, 'source.txt')
    assert.deepEqual(found?.original.bytes, Buffer.from('old'))
    assert.deepEqual(found?.proposed.bytes, Buffer.from('new\n'))
    assert.equal(found?.original.id, action.original.id)
    assert.equal(found?.proposed.id, action.proposed.id)
    assert.equal(getAction(db, 'other', action.id), null)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

