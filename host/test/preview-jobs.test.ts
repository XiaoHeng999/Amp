import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { createPreviewJob, getPreviewJob } from '../src/tasks/preview-jobs.js'

await test('08.01 a preview job retains its specified input and project version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  const db = openDatabase(dir)
  try {
    const { taskId } = createTask(db, dir, 'preview', 'preview fixture')
    const job = createPreviewJob(db, taskId, 2, Buffer.from('version two'), { width: 320 })
    assert.equal(job.projectVersion, 2)
    assert.equal(getPreviewJob(db, job.id)?.input.toString(), 'version two')
    assert.deepEqual(getPreviewJob(db, job.id)?.parameters, { width: 320 })
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
