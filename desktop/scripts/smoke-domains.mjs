import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { preview } from 'vite'
import { execFileSync } from 'node:child_process'
import { createPreviewJob, runPreviewJob } from '../../host/dist/src/domains/preview-jobs.js'
import { createSceneCopy, setSceneMaterial, renderScenePreview } from '../../host/dist/src/domains/blender/blender-workflow.js'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { createTask } from '../../host/dist/src/tasks/task-service.js'
import { startRun } from '../../host/dist/src/tasks/resume-service.js'
import { createCodingChangeSet, approveCodingChangeSet, executeCodingChangeSet, runCodingProjectTests } from '../../host/dist/src/domains/coding/coding-change-sets.js'
import { readPcbProject, snapshotPcbProject, registerPcbDelivery } from '../../host/dist/src/domains/pcb/pcb-workflow.js'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(join(desktop, 'package.json'))
const { _electron } = require('playwright-core')
const dir = mkdtempSync(join(homedir(), '.amp-smoke-'))
const profile = join(dir, 'profile')
mkdirSync(profile)
let server
let app
try {
  const db = openDatabase(profile)
  const { taskId } = createTask(db, dir, 'smoke', 'domain reports')
  const deliveries = []
  const jobs = []
  const blender = process.env.BLENDER_BIN || 'blender'
  let report
  try {
    const source = join(dir, 'source.blend')
    execFileSync(blender, ['-b', '--factory-startup', '--python-expr',
      `import bpy; r=bpy.context.scene.render; r.resolution_x=r.resolution_y=32; r.resolution_percentage=100; bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(source)})`], { timeout: 30000 })
    for (const version of [1, 2]) {
      const scene = createSceneCopy(source, dir, version)
      await setSceneMaterial(blender, scene, 'Cube', 'AmpV' + version, true, version === 1 ? [1, 0, 0] : [0, 0, 1])
      const job = createPreviewJob(db, taskId, version, readFileSync(scene.path), {})
      const done = await runPreviewJob(db, job.id, bytes => renderScenePreview(blender, bytes))
      assert.equal(done.status, 'completed', done.error)
      jobs.push(done)
    }
    const run = startRun(db, dir, taskId, 'fixture')
    writeFileSync(join(dir, 'a.txt'), 'old')
    const set = createCodingChangeSet(db, dir, run.runId, [{ target: 'a.txt', proposed: Buffer.from('new') }])
    approveCodingChangeSet(db, dir, set.id, 'alice')
    executeCodingChangeSet(db, dir, set.id)
    report = await runCodingProjectTests(db, dir, set.id, { command: process.execPath, args: ['-e', "console.error('FAIL sample'); process.exit(1)"] })
    assert.equal(db.prepare('SELECT checkpoint FROM steps WHERE task_id = ?').get(taskId)?.checkpoint, 'test_needs_fix')
    if (!process.argv.includes('--core-only')) {
      writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
      for (const version of [1, 2]) {
        const outline = version === 1 ? '' : '(gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts"))'
        writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) ' + outline + ')')
        const snapshot = snapshotPcbProject(readPcbProject(dir, 'sample'), dir, version)
        deliveries.push(registerPcbDelivery(db, taskId, snapshot))
      }
    }
  } finally { db.close() }
  server = await preview({ root: desktop, configFile: false, preview: { host: '127.0.0.1', port: 5173, strictPort: true } })
  app = await _electron.launch({ executablePath: require('electron'), args: [desktop, '--user-data-dir=' + profile, '--no-sandbox'] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,dir)
  await page.evaluate(({ taskId }) => {
    localStorage.setItem('amp.recentTaskId', taskId)
  }, { dir, taskId })
  await page.reload()
  await page.getByText('变更集 ' + report.changeSetId, { exact: false }).click()
  await page.getByText('报告 ID：' + report.id).waitFor()
  assert.equal(await page.getByLabel('失败摘要').innerText(), 'FAIL sample')
  await page.getByText('查看代码变更').click()
  await page.locator('pre').filter({ hasText: '+new' }).waitFor()
  console.log('08.07', taskId, report.id)
  // Capture the OS handoff without launching an external editor.
  await app.evaluate(({ shell }) => {
    shell.openPath = async path => { globalThis.lastProject = path; return '' }
  })
  async function waitForProject(target) {
    const deadline = Date.now() + 5000
    while (await app.evaluate(() => globalThis.lastProject) !== target) {
      if (Date.now() > deadline) throw new Error('project handoff failed')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  // Hold the first real image response until V2 is displayed.
  await app.evaluate((_, id) => {
    const request = globalThis.fetch
    globalThis.firstImage = new Promise(started => {
      globalThis.fetch = async (...args) => {
        const result = await request(...args)
        if (String(args[0]).endsWith('/'+id+'/image')) {
          globalThis.fetch = request
          started()
          await new Promise(release => { globalThis.releaseImage = release })
        }
        return result
      }
    })
  }, jobs[0].id)
  await page.getByText('版本 1 · completed').click()
  await app.evaluate(() => globalThis.firstImage)
  for (const version of [2, 1]) {
    await page.getByText('版本 ' + version + ' · completed').click()
    const image = page.getByAltText('当前版本渲染图')
    await image.evaluate(node => node.decode())
    if (version === 2) {
      const src = await image.getAttribute('src')
      await app.evaluate(() => globalThis.releaseImage())
      await page.getByLabel('对比版本').selectOption(jobs[0].id)
      await page.getByAltText('对比版本渲染图').evaluate(node => node.decode())
      assert.equal(await image.getAttribute('src'),src)
      await page.getByLabel('对比版本').selectOption('')
    }
    const job = jobs[version - 1]
    await page.getByText('打开对应工程').click()
    const target = join(profile, 'previews', job.id, 'scene-v' + version + '.blend')
    await waitForProject(target)
    assert.deepEqual(readFileSync(target), job.input)
    console.log('08.24', version, job.id, job.resultId)
  }
  for (const delivery of deliveries) {
    await page.getByText('版本 ' + delivery.version + ' · ' + delivery.issues.length + ' 个问题').click()
    await page.getByAltText('板图版本 ' + delivery.version).waitFor()
    await page.getByText('打开此版本工程').click()
    const target = join(profile, 'pcb-deliveries', delivery.id, 'sample.kicad_pcb')
    await waitForProject(target)
    assert.deepEqual(readFileSync(target), delivery.files.find(file => file.name === 'sample.kicad_pcb').bytes)
    console.log('08.29', delivery.version, delivery.id)
  }
} finally {
  await app?.close()
  server?.httpServer.close()
  rmSync(dir, { recursive: true, force: true })
}
