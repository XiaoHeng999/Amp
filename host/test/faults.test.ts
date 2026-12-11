import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { proposeAction } from '../src/tools/actions.js'
import { armWriteFault, consumeWriteFault } from '../src/tools/faults.js'

await test('04.17 fault is restricted to a chosen action and fires once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-fault-'))
  const previous = process.env.AMP_ENABLE_TEST_FAULTS
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    delete process.env.AMP_ENABLE_TEST_FAULTS
    assert.throws(() => armWriteFault(db, dir, action.id), /TEST_FAULTS_DISABLED/)
    process.env.AMP_ENABLE_TEST_FAULTS = '1'
    armWriteFault(db, dir, action.id)
    assert.equal(consumeWriteFault(db, 'other'), false)
    assert.equal(consumeWriteFault(db, action.id), true)
    assert.equal(consumeWriteFault(db, action.id), false)
    db.close()
  } finally {
    if (previous === undefined) delete process.env.AMP_ENABLE_TEST_FAULTS
    else process.env.AMP_ENABLE_TEST_FAULTS = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
