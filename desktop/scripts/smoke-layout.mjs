import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
// Exercise real local Host queries, delaying one response to force an A → B → A race.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const out = process.env.AMP_EVAL_EVIDENCE
if (!out) throw new Error('Set AMP_EVAL_EVIDENCE')
const profile = mkdtempSync(join(tmpdir(),'amp-layout-'))
const workspace = mkdtempSync(join(homedir(),'.amp-layout-'))
let app
const report = { passed:false, zoom:[] }
try {
  const env = {...process.env}
  delete env.AMP_DESKTOP_LIVE
  delete env.DEEPSEEK_API_KEY
  app = await _electron.launch({ executablePath:resolve('desktop/release/linux-unpacked/amp-desktop'),
    args:['--user-data-dir='+profile,'--no-sandbox'], env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  const first = await page.evaluate(async root => {
    localStorage.setItem('amp.layout.v1','invalid')
    const {taskId} = await window.amp.createTask(root,'第一项任务',crypto.randomUUID())
    await window.amp.createTask(root,'第二项任务',crypto.randomUUID())
    localStorage.setItem('amp.recentTaskId',taskId)
    return taskId
  },workspace)
  await app.evaluate(({ BrowserWindow }, id) => {
    BrowserWindow.getAllWindows()[0].setContentSize(1366,768)
    const request = globalThis.fetch
    let slow = true, failReport = true
    globalThis.fetch = async (...args) => {
      const response = await request(...args)
      const url = String(args[0])
      if (slow && url.endsWith('/tasks/'+id)) {
        slow = false
        globalThis.slowStarted = true
        await new Promise(resolve => { globalThis.releaseRequest = resolve })
      }
      if (failReport && url.endsWith('/test-reports')) {
        failReport = false
        throw Error('报告请求中断')
      }
      return response
    }
  },first)
  await page.reload()
  const task = name => page.locator('.tasks button').filter({hasText:name})
  await task('第二项任务').waitFor()
  assert.ok(await app.evaluate(() => globalThis.slowStarted))
  await task('第二项任务').click()
  await page.getByRole('heading',{name:'第二项任务'}).waitFor()
  await page.getByText('报告请求中断',{exact:false}).waitFor()
  await page.getByRole('button',{name:'重试'}).click()
  await page.getByText('报告请求中断',{exact:false}).waitFor({state:'hidden'})
  await task('第一项任务').click()
  await page.getByRole('heading',{name:'第一项任务'}).waitFor()
  await page.getByRole('button',{name:'开始任务'}).click()
  await page.getByLabel('回复',{exact:true}).fill('草稿')
  await app.evaluate(() => globalThis.releaseRequest())
  await page.getByRole('button',{name:'工作台',exact:true}).click()
  assert.equal(await page.getByLabel('回复',{exact:true}).inputValue(),'草稿')
  report.race = true
  for (const factor of [1.25,1.5]) {
    await app.evaluate(({BrowserWindow}, zoom) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(zoom),factor)
    await page.waitForFunction(f => Math.abs(window.innerWidth*f-1366)<3,factor)
    const goal = page.getByLabel('目标',{exact:true})
    await goal.focus()
    await page.keyboard.press('Control+3')
    assert.equal(await page.locator('.shell').getAttribute('data-mode'),'workbench')
    await page.getByRole('button',{name:'提交回复'}).click({trial:true})
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth))
    report.zoom.push(factor)
  }
  report.passed=true
} finally {
  writeFileSync(join(out,'layout.json'),JSON.stringify(report,null,2))
  await app?.close()
  for (const dir of [profile,workspace]) rmSync(dir,{recursive:true,force:true})
}
