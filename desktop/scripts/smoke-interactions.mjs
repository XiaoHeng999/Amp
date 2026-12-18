// Isolated packaged desktop checks. No system-wide keyboard input or live credentials.
import { _electron } from 'playwright-core'
import { mkdtempSync, rmSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'

const root = mkdtempSync(join(tmpdir(),'amp-deep-'))
const folder = realpathSync.native(mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(),'深度测试 ')))
const out = process.env.AMP_EVAL_EVIDENCE
if (out) mkdirSync(out,{recursive:true})
const env = {...process.env}
delete env.AMP_DESKTOP_LIVE
delete env.DEEPSEEK_API_KEY
const report = {errors:[],sizes:[],passed:false}
let app
try {
  app = await _electron.launch({executablePath, args:profileArgs(root),env})
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => report.errors.push(e.name))
  const button = name => page.getByRole('button',{name,exact:true})
  const goal = page.getByLabel('目标',{exact:true})
  const main = page.locator('main')
  await page.getByText('Host 已连接').waitFor()
  await app.evaluate(({dialog})=>{dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]})})
  await button('打开项目目录').click()
  await button('打开项目目录').waitFor()
  await selectWorkspace(app,page,folder)
  await goal.fill('单击与双击验证')
  await button('创建任务').evaluate(el=>{el.click();el.click()})
  await button('开始任务').waitFor()
  report.doubleClickCount = (await page.evaluate(w=>window.amp.listTasks(w),folder)).length
  assert.equal(report.doubleClickCount,1)
  report.beforeStart = await main.locator('.pill').first().innerText()
  await button('开始任务').click()
  await page.getByLabel('回复',{exact:true}).waitFor()
  await button('取消任务').click()
  await main.getByText('已取消',{exact:true}).waitFor()
  await goal.fill('一步启动')
  await button('创建并开始').evaluate(el=>{el.click();el.click()})
  await page.getByLabel('回复',{exact:true}).waitFor()
  const tasks=await page.evaluate(w=>window.amp.listTasks(w),folder)
  assert.equal(tasks.length,2)
  const created=tasks.filter(t=>t.goal==='一步启动')
  assert.equal(created.length,1)
  const events=await page.evaluate(([w,id])=>window.amp.getEvents(w,id,0),[folder,created[0].id])
  report.immediateStartCount=events.filter(e=>e.kind==='run.started').length
  assert.equal(report.immediateStartCount,1)
  await button('取消任务').click()
  await main.getByText('已取消',{exact:true}).waitFor()
  await goal.fill('行'.repeat(10000))
  for(const width of [1366,900,640,420,360]) {
    await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setContentSize(w,680),width)
    await page.waitForFunction(w=>innerWidth===w,width)
    await goal.press('Control+End')
    await button('创建任务').click({trial:true})
    const sample=await page.evaluate(()=>({
      width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
      barOverflow:document.querySelector('header.bar').scrollWidth-innerWidth,
      mainOverflow:document.querySelector('main').scrollWidth-document.querySelector('main').clientWidth,
      clipped:[...document.querySelectorAll('header.bar button')].filter(el=>{
        const r=el.getBoundingClientRect()
        return r.width && (r.right>innerWidth+1 || r.left<0)
      }).map(el=>el.textContent)
    }))
    report.sizes.push(sample)
    if(out) await page.screenshot({path:join(out,'task-'+width+'.png')})
  }
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1200,760))
  await goal.fill('错误后保留草稿')
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]})},join(folder,'已移走'))
  await button('选择工作区').click()
  const alert = main.getByRole('alert').last()
  await alert.waitFor()
  report.rawError = /Error:|ENOENT|remote method|IPC/.test(await alert.innerText())
  report.draftSurvived = await goal.inputValue()==='错误后保留草稿'
  await button('打开对话').click()
  await page.getByText(/未配置模型/).waitFor()
  report.offlineHint = await page.getByText(/未配置模型/).count()>0
  assert.equal(report.rawError,false)
  assert.equal(report.draftSurvived,true)
  assert.equal(report.offlineHint,true)
  assert.equal(report.beforeStart,'待开始')
  for (const size of report.sizes) {
    assert.equal(size.overflow,0)
    assert.equal(size.mainOverflow,0)
    assert.equal(size.barOverflow,0)
    assert.deepEqual(size.clipped,[])
  }
  assert.deepEqual(report.errors,[])
  report.passed=true
} finally {
  console.log(JSON.stringify(report))
  if(out) writeFileSync(join(out,'interactions.json'),JSON.stringify(report,null,2))
  await app?.close()
  for(const dir of [root,folder]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
