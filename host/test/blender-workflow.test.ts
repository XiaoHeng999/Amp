import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSceneCopy, parseBlenderVersion, probeBlender, renderScenePreview, setSceneMaterial } from '../src/domains/blender/blender-workflow.js'
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { createPreviewJob, getPreviewJob, runPreviewJob } from '../src/domains/preview-jobs.js'

const blender = process.env.AMP_TEST_BLENDER || (process.platform === 'win32'
  ? 'D:/Blender/blender.exe'
  : join(process.env.HOME ?? '', '.cache/blender-video/blender-4.5.3-linux-x64/blender'))

await test('08.20 Blender probe reports version or missing environment', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-blender-'))
  try {
    assert.deepEqual(parseBlenderVersion('Blender 4.5.3\r\n'), { available: true, version: '4.5.3' })
    assert.deepEqual(await probeBlender(process.execPath), { available: false, reason: 'invalid_version' })
    if (process.platform !== 'win32') {
      const executable = join(dir, 'blender')
      writeFileSync(executable, '#!/bin/sh\necho "Blender 4.5.3"\n')
      chmodSync(executable, 0o700)
      assert.deepEqual(await probeBlender(executable), { available: true, version: '4.5.3' })
    }
    assert.deepEqual(await probeBlender(join(dir, 'missing')), { available: false, reason: 'not_found' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.23 two scene versions produce their own render results', { skip: !existsSync(blender) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-render-real-'))
  const db = openDatabase(dir)
  try {
    const source = join(dir, 'source.blend')
    const setup = spawnSync(blender, ['-b', '--factory-startup', '--python-expr', `import bpy; bpy.context.scene.render.resolution_x=32; bpy.context.scene.render.resolution_y=32; bpy.context.scene.render.resolution_percentage=100; bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(source)})`], { encoding: 'utf8', timeout: 30_000 })
    assert.equal(setup.status, 0, setup.stderr)
    const first = createSceneCopy(source, dir, 1)
    const second = createSceneCopy(source, dir, 2)
    await setSceneMaterial(blender, first, 'Cube', 'AmpRed', true, [1, 0, 0])
    await setSceneMaterial(blender, second, 'Cube', 'AmpBlue', true, [0, 0, 1])
    const { taskId } = createTask(db, dir, 'render-versions', 'render scenes')
    const firstJob = createPreviewJob(db, taskId, 1, readFileSync(first.path), {})
    const secondJob = createPreviewJob(db, taskId, 2, readFileSync(second.path), {})
    await Promise.all([runPreviewJob(db, firstJob.id, bytes => renderScenePreview(blender, bytes)), runPreviewJob(db, secondJob.id, bytes => renderScenePreview(blender, bytes))])
    assert.equal(getPreviewJob(db, firstJob.id)?.status, 'completed')
    assert.equal(getPreviewJob(db, secondJob.id)?.status, 'completed')
    assert.notEqual(getPreviewJob(db, firstJob.id)?.resultId, getPreviewJob(db, secondJob.id)?.resultId)
    // A different PNG digest may reflect metadata only. Check the actual centre pixel.
    for (const [job, channel] of [[firstJob, 0], [secondJob, 2]] as const) {
      const id = getPreviewJob(db, job.id)?.resultId
      assert.ok(id)
      const png = db.prepare('SELECT content FROM snapshots WHERE id=?').get(id)?.content
      assert.ok(png instanceof Uint8Array)
      const file = join(dir, 'preview.png')
      writeFileSync(file, png)
      const check = spawnSync(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python-expr',
        `import bpy; p=bpy.data.images.load(${JSON.stringify(file)}).pixels; rgb=list(p[(16*32+16)*4:(16*32+16)*4+3]); print("PIXEL",rgb); assert rgb[${channel}] > max(rgb[:${channel}]+rgb[${channel}+1:])+0.05`],
      { encoding: 'utf8', timeout: 30_000 })
      assert.equal(check.status, 0, check.stdout + check.stderr)
    }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('08.22 controlled material edit survives reopening a Blender copy', { skip: !existsSync(blender) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-blender-real-'))
  try {
    const source = join(dir, 'source.blend')
    const setup = spawnSync(blender, ['-b', '--factory-startup', '--python-expr', `import bpy; bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(source)})`], { encoding: 'utf8', timeout: 30_000 })
    assert.equal(setup.status, 0, setup.stderr)
    const copy = createSceneCopy(source, dir, 1)
    const before = readFileSync(copy.path)
    await assert.rejects(setSceneMaterial(blender, copy, 'Cube', 'AmpBlue', false), /MATERIAL_ACTION_NOT_APPROVED/)
    await assert.rejects(setSceneMaterial(blender, copy, 'AbsentObject', 'AmpBlue', true), /BLENDER_MATERIAL_FAILED/)
    assert.deepEqual(readFileSync(copy.path), before)
    await setSceneMaterial(blender, copy, 'Cube', 'AmpBlue', true)
    const inspect = spawnSync(blender, ['-b', copy.path, '--python-expr', "import bpy; print('MATERIAL=' + bpy.data.objects['Cube'].active_material.name)"], { encoding: 'utf8', timeout: 30_000 })
    assert.equal(inspect.status, 0, inspect.stderr)
    assert.match(inspect.stdout, /MATERIAL=AmpBlue/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.21 modifying a versioned scene copy preserves the source digest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-blender-'))
  try {
    const source = join(dir, 'source.blend')
    writeFileSync(source, 'original scene')
    const copy = createSceneCopy(source, dir, 1)
    writeFileSync(copy.path, 'modified scene')
    assert.equal(copy.version, 1)
    assert.equal(readFileSync(source, 'utf8'), 'original scene')
    assert.notEqual(readFileSync(copy.path, 'utf8'), 'original scene')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
