import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { createPreviewJob, getPreviewJob, runPreviewJob } from '../src/tasks/preview-jobs.js'
import { getSnapshot } from '../src/storage/snapshots.js'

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

await test('08.02 rendering runs asynchronously and saves a result reference', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  const db = openDatabase(dir)
  try {
    const { taskId } = createTask(db, dir, 'preview-async', 'preview fixture')
    const job = createPreviewJob(db, taskId, 1, Buffer.from('scene'), {})
    let finish: ((bytes: Buffer) => void) | undefined
    const rendering = runPreviewJob(db, job.id, () => new Promise<Buffer>(resolve => { finish = resolve }))
    assert.equal(getPreviewJob(db, job.id)?.status, 'running')
    assert.equal(getPreviewJob(db, job.id)?.input.toString(), 'scene')
    if (!finish) throw new Error('Renderer did not start')
    finish(Buffer.from('image'))
    await rendering
    const completed = getPreviewJob(db, job.id)
    assert.equal(completed?.status, 'completed')
    assert.equal(completed?.resultId && getSnapshot(db, completed.resultId)?.bytes?.toString(), 'image')
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
