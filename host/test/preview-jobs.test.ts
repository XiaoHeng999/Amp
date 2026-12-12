import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { createPreviewJob, getPreviewJob, runPreviewJob } from '../src/domains/preview-jobs.js'
import { getSnapshot } from '../src/storage/snapshots.js'
import { startHost } from '../src/server.js'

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

await test('08.03 Host lists preview results by project version for Desktop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  const db = openDatabase(dir)
  const { taskId } = createTask(db, dir, 'preview-list', 'preview fixture')
  const job = createPreviewJob(db, taskId, 3, Buffer.from('scene'), {})
  await runPreviewJob(db, job.id, () => Promise.resolve(Buffer.from('image')))
  db.close()
  const host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
  try {
    const response = await fetch(`${host.url}/tasks/${taskId}/previews`, { headers: { 'x-amp-workspace': dir } })
    assert.equal(response.status, 200)
    const body: unknown = await response.json()
    assert.ok(body && typeof body === 'object' && 'previews' in body && Array.isArray(body.previews))
    const previews: unknown[] = body.previews
    const first = previews[0]
    assert.ok(first && typeof first === 'object' && 'projectVersion' in first && 'status' in first)
    assert.equal(first.projectVersion, 3)
    assert.equal(first.status, 'completed')
  } finally { await host.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.24 an old render opens its own input project', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  const db = openDatabase(dir)
  const { taskId } = createTask(db, dir, 'preview-project', 'open old version')
  const oldJob = createPreviewJob(db, taskId, 1, Buffer.from('old scene'), {})
  await runPreviewJob(db, oldJob.id, () => Promise.resolve(Buffer.from('old render')))
  createPreviewJob(db, taskId, 2, Buffer.from('new scene'), {})
  db.close()
  const host = await startHost({ dataDir: dir, port: 0, workspaceRoot: dir })
  try {
    const image = `${host.url}/preview-jobs/${oldJob.id}/image`
    const denied = await fetch(image, { headers: { 'x-amp-workspace': 'other' } })
    assert.equal(denied.status, 404)
    const allowed = await fetch(image, { headers: { 'x-amp-workspace': dir } })
    assert.deepEqual(await allowed.json(), { base64: Buffer.from('old render').toString('base64') })
    const response = await fetch(`${host.url}/preview-jobs/${oldJob.id}/project`, { headers: { 'x-amp-workspace': dir } })
    assert.equal(response.status, 200)
    const body: unknown = await response.json()
    assert.ok(body && typeof body === 'object' && 'base64' in body && typeof body.base64 === 'string')
    assert.equal(Buffer.from(body.base64, 'base64').toString(), 'old scene')
  } finally { await host.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.02 rendering runs asynchronously and saves a result reference', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  const db = openDatabase(dir)
  try {
    const { taskId } = createTask(db, dir, 'preview-async', 'preview fixture')
    const previous = createPreviewJob(db, taskId, 1, Buffer.from('old'), {})
    await runPreviewJob(db, previous.id, () => Promise.resolve(Buffer.from('old image')))
    const job = createPreviewJob(db, taskId, 2, Buffer.from('scene'), {})
    let finish: ((bytes: Buffer) => void) | undefined
    const rendering = runPreviewJob(db, job.id, () => new Promise<Buffer>(resolve => { finish = resolve }))
    assert.equal(getPreviewJob(db, job.id)?.status, 'running')
    assert.equal(getPreviewJob(db, job.id)?.input.toString(), 'scene')
    assert.equal(getPreviewJob(db, previous.id)?.input.toString(), 'old')
    if (!finish) throw new Error('Renderer did not start')
    finish(Buffer.from('image'))
    await rendering
    const completed = getPreviewJob(db, job.id)
    assert.equal(completed?.status, 'completed')
    assert.equal(completed?.resultId && getSnapshot(db, completed.resultId)?.bytes?.toString(), 'image')
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
