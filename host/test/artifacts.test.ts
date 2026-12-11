import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import { artifactBytes, listArtifacts } from '../src/storage/artifacts.js'

await test('06.11 verified artifact links action and immutable actual bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-artifact-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'file.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'file.txt', Buffer.from('approved'), 'alice', new Date(Date.now() + 60000).toISOString())
    approveAction(db, dir, action.id, 'alice')
    const [artifact] = listArtifacts(db, taskId)
    assert.equal(artifact?.actionId, action.id)
    assert.equal(artifact?.stepId, action.stepId)
    assert.equal(artifact?.originalId, action.original.id)
    assert.equal(artifact?.version, 1)
    assert.deepEqual(artifact && artifactBytes(db, artifact), Buffer.from('approved'))
    writeFileSync(join(dir, 'file.txt'), 'manual edit')
    assert.deepEqual(artifact && artifactBytes(db, artifact), Buffer.from('approved'))
    approveAction(db, dir, action.id, 'alice')
    assert.equal(listArtifacts(db, taskId).length, 1)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
