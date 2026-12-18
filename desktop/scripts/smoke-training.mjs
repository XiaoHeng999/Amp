// Replay a measured log (AMP_TRAIN_REPORT) or a fixed fixture in a disposable project.
import { _electron } from 'playwright-core'
import { mkdtempSync, rmSync, realpathSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { executablePath, profileArgs } from './packaged.mjs'
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {appendTaskEvent} from '../../host/dist/src/storage/task-events.js'
import {createTask} from '../../host/dist/src/tasks/task-service.js'
import {startRun} from '../../host/dist/src/tasks/resume-service.js'
import * as coding from '../../host/dist/src/domains/coding/coding-change-sets.js'

const profile = mkdtempSync(join(tmpdir(), 'amp-training-'))
const project = realpathSync.native(mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(), 'ResNet-')))
const out = process.env.AMP_EVAL_EVIDENCE || tmpdir()
const env = {...process.env}
delete env.DEEPSEEK_API_KEY
delete env.AMP_DESKTOP_LIVE
const log = process.env.AMP_TRAIN_REPORT ? JSON.parse(readFileSync(process.env.AMP_TRAIN_REPORT,'utf8')).stdout :
  [0.9095,0.938,0.942].map((accuracy,i)=>JSON.stringify({epoch:i+1,accuracy,loss:[0.694862,0.128792,0.081878][i],seconds:[0.855,0.489,0.486][i]})).join('\n')
let app
try {
  const db = openDatabase(profile)
  const {taskId} = createTask(db,project,'training','ResNet · 手写数字识别')
  const {runId} = startRun(db,project,taskId,'训练评估')
  const {id} = coding.createCodingChangeSet(db,project,runId,[{target:'metrics.txt',proposed:Buffer.from(log)}])
  coding.approveCodingChangeSet(db,project,id,'fixture')
  coding.executeCodingChangeSet(db,project,id)
  db.exec('BEGIN')
  for(let i=1;i<=1000;i++) appendTaskEvent(db,taskId,'test.progress','已处理批次 '+i)
  db.exec('COMMIT')
  const result=await coding.runCodingProjectTests(db,project,id,{command:process.execPath,args:['-e',
    'console.log("{bad json}");console.log(require("node:fs").readFileSync("metrics.txt","utf8"))']})
  assert.equal(result.exitCode,0)
  db.close()
  app = await _electron.launch({ executablePath,args:profileArgs(profile),env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(10000)
  const resize = w=>app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,850),w)
  await page.getByText('Host 已连接').waitFor()
  await resize(1366)
  await selectWorkspace(app,page,project)
  await page.evaluate(id=>localStorage.setItem('amp.recentTaskId',id),taskId)
  await page.reload()
  await page.getByRole('button',{name:'工作台',exact:true}).click()
  const open=page.getByText('变更集 '+id,{exact:false})
  await open.waitFor()
  const start=Date.now()
  await open.click()
  const table=page.getByLabel('训练指标')
  await table.waitFor()
  const elapsedMs=Date.now()-start
  assert.equal(await table.locator('tbody tr').count(),3)
  assert.match(await table.innerText(),/94.20%/)
  const sizes=[]
  for(const width of [1366,700]){
    await resize(width)
    await page.waitForTimeout(250)
    await table.scrollIntoViewIfNeeded()
    const dimensions=await table.evaluate(t=>({width:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,tableRight:t.getBoundingClientRect().right}))
    sizes.push(dimensions)
    assert.ok(dimensions.overflow<=1 && dimensions.tableRight<=dimensions.width)
    await page.screenshot({path:join(out,'training-'+width+'.png')})
  }
  await page.locator('main summary').filter({hasText:'执行记录'}).click()
  const feed=page.locator('main .feed li')
  assert.equal(await feed.count(),50)
  await page.getByText('加载更早记录').click()
  assert.equal(await feed.count(),100)
  const report={passed:true,elapsedMs,sizes,events:1004,initialRows:50,expandedRows:100}
  writeFileSync(join(out,'training.json'),JSON.stringify(report,null,2))
  console.log(report)
} finally {
  await app?.close()
  for(const path of [profile,project]) rmSync(path,{recursive:true,force:true,maxRetries:5})
}
