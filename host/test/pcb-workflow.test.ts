import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkPcbRules, listPcbDeliveries, readPcbProject, registerPcbDelivery, snapshotPcbProject, renderPcbSvg } from '../src/domains/pcb/pcb-workflow.js'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { createPreviewJob, getPreviewJob, runPreviewJob } from '../src/domains/preview-jobs.js'

await test('08.25 KiCad reader lists board and project files needed for the sample', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew) (gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts")))')
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    assert.deepEqual(readPcbProject(dir, 'sample').files, ['sample.kicad_pcb', 'sample.kicad_pro'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.29 corrected and original PCB deliveries retain their own report and board', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew))')
    const old = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 1)
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts")))')
    const next = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 2)
    const { taskId } = createTask(db, dir, 'pcb-delivery', 'deliver boards')
    registerPcbDelivery(db, taskId, old)
    registerPcbDelivery(db, taskId, next)
    const deliveries = listPcbDeliveries(db, taskId)
    assert.deepEqual(deliveries.map(item => [item.version, item.issues.length]), [[2, 0], [1, 1]])
    assert.match(deliveries[1]?.files.find(file => file.name === 'sample.kicad_pcb')?.bytes.toString() ?? '', /generator pcbnew/)
    assert.notEqual(deliveries[0]?.preview.toString(), deliveries[1]?.preview.toString())
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.28 known missing-outline board reports the expected rule violation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew))')
    const snapshot = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 1)
    assert.deepEqual(checkPcbRules(snapshot), [{ code: 'MISSING_BOARD_OUTLINE', detail: 'No Edge.Cuts rectangle found' }])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.27 old and new board snapshots have separate preview references', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts")))')
    const old = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 1)
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (gr_rect (start 0 0) (end 20 10) (layer "Edge.Cuts")))')
    const next = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 2)
    const { taskId } = createTask(db, dir, 'pcb-preview', 'preview two boards')
    const oldJob = createPreviewJob(db, taskId, 1, readFileSync(join(old.path, 'sample.kicad_pcb')), {})
    const nextJob = createPreviewJob(db, taskId, 2, readFileSync(join(next.path, 'sample.kicad_pcb')), {})
    await Promise.all([runPreviewJob(db, oldJob.id, bytes => Promise.resolve(renderPcbSvg(bytes))), runPreviewJob(db, nextJob.id, bytes => Promise.resolve(renderPcbSvg(bytes)))])
    assert.equal(getPreviewJob(db, oldJob.id)?.status, 'completed')
    assert.notEqual(getPreviewJob(db, oldJob.id)?.resultId, getPreviewJob(db, nextJob.id)?.resultId)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.26 a versioned KiCad snapshot opens independently of its source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew))')
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    const snapshot = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 1)
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator changed))')
    assert.match(readPcbProject(snapshot.path, 'sample').board, /generator pcbnew/)
    assert.notEqual(readFileSync(join(dir, 'sample.kicad_pcb'), 'utf8'), readFileSync(join(snapshot.path, 'sample.kicad_pcb'), 'utf8'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('PCB snapshot copies repeated model references once and rejects paths outside the project', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (model "./part.step") (model "part.step"))')
    writeFileSync(join(dir, 'part.step'), 'model')
    const project = readPcbProject(dir, 'sample')
    const snapshot = snapshotPcbProject(project, dir, 1)
    assert.deepEqual(snapshot.files, ['sample.kicad_pcb', 'sample.kicad_pro', 'part.step'])
    assert.throws(() => snapshotPcbProject({ ...project, files: ['../outside'] }, dir, 2), /INVALID_TARGET/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
