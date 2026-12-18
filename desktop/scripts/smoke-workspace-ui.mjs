import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, realpathSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { createTask } from '../../host/dist/src/tasks/task-service.js'
import { startRun } from '../../host/dist/src/tasks/resume-service.js'
import { writeConversation } from '../../host/dist/src/conversations/commands.js'
import { getConversation } from '../../host/dist/src/conversations/store.js'
import { proposeAction,approveAction } from '../../host/dist/src/tools/actions.js'
import { piReadTool } from '../../host/dist/src/pi-tools.js'

const root=mkdtempSync(join(tmpdir(),'amp-approval-'))
const workspace=realpathSync.native(mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(),'Amp 审批-')))
let app
const db=openDatabase(root)
try {
  const task=createTask(db,workspace,'task','并发审阅')
  const run=startRun(db,workspace,task.taskId,'test')
  writeFileSync(join(workspace,'source.txt'),'文档')
  const read=piReadTool(db,workspace,task.taskId,run.runId)
  for(let i=0;i<20;i++) await read.execute(String(i),{path:'source.txt'})
  const action=proposeAction(db,workspace,run.runId,'result.txt',Buffer.from('确认正文'),'desktop-user',new Date(Date.now()+90000).toISOString())
  const env={...process.env}
  delete env.DEEPSEEK_API_KEY
  delete env.AMP_DESKTOP_LIVE
  app=await _electron.launch({executablePath,args:profileArgs(root),env})
  const page=await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.getByText('Host 已连接').waitFor()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1366,768))
  await selectWorkspace(app,page,workspace)
  await page.getByTitle('并发审阅',{exact:true}).click()
  await page.locator('main h1').waitFor()
  const button=(page,name)=>page.getByRole('button',{name,exact:true})
  await button(page,'打开对话').click()
  await button(page,'关联当前任务').click()
  const rail=p=>p.getByRole('complementary',{name:'项目执行'})
  await rail(page).getByText('读取 20 次',{exact:false}).waitFor()
  assert.equal(await rail(page).locator('details:has(.feed)').first().evaluate(d=>d.open),false)
  const other=app.waitForEvent('window')
  await app.evaluate(async({BrowserWindow,app})=>{
    const first=BrowserWindow.getAllWindows()[0]
    const second=new BrowserWindow({webPreferences:{preload:app.getAppPath()+'/dist-electron/electron/preload.js',contextIsolation:true,sandbox:true}})
    await second.loadURL(first.webContents.getURL())
  })
  const second=await other
  second.setDefaultTimeout(8000)
  await button(second,'打开对话').click()
  const both=[page,second]
  await Promise.all(both.map(p=>button(rail(p),'批准并写入').waitFor()))
  // Deliver both clicks against visible cards without an intervening status poll.
  await Promise.all(both.map(p=>button(rail(p),'批准并写入').evaluate(b=>b.click())))
  await Promise.all(both.map(p=>rail(p).getByText('已写入',{exact:true}).waitFor()))
  assert.equal(db.prepare('SELECT attempt_count FROM actions WHERE id=?').get(action.id).attempt_count,1)
  assert.equal(db.prepare('SELECT count(*) n FROM artifacts').get().n,1)
  assert.equal(readFileSync(join(workspace,'result.txt'),'utf8'),'确认正文')
  const first=db.prepare('SELECT id,actual_id FROM artifacts').get()
  const source=db.prepare('SELECT conversation_id FROM conversation_sources').get()
  const c=getConversation(db,workspace,source.conversation_id)
  const next=startRun(db,workspace,task.taskId,'test')
  const revised=proposeAction(db,workspace,next.runId,'result.txt',Buffer.from('新标题\n第二版'),'desktop-user',new Date(Date.now()+60000).toISOString())
  approveAction(db,workspace,revised.id,'desktop-user')
  writeConversation(db,workspace,{version:1,command:'turn.submit',requestId:'quote',intent:'plan',
    conversationId:c.id,branchId:c.branchId,expectedHead:c.headMessageId,revision:c.revision,
    steps:[{goal:'复核',after:0,target:'comment.md'}],
    parts:[{kind:'text',text:'历史成果 result.txt · V1 · L1–1 · '+first.id+' · '+first.actual_id}]})
  await page.reload()
  await button(page,'打开对话').click()
  await rail(page).getByText('读取 20 次',{exact:false}).waitFor()
  assert.equal(await button(rail(page),'批准并写入').count(),0)
  await button(page,'查看引用原文 · V1').click()
  await page.getByText('已有新版。',{exact:false}).waitFor()
  assert.equal(await page.locator('.chat-log .line-review pre').innerText(),'确认正文')
  await button(page,'在工作台定位原版').click()
  await page.getByText('历史版本 1 · result.txt',{exact:true}).waitFor()
  if(process.env.AMP_EVAL_EVIDENCE) writeFileSync(join(process.env.AMP_EVAL_EVIDENCE,'workspace-ui.json'),JSON.stringify({passed:true,reads:20,windows:2,concurrentWrites:1,pinnedVersion:1}))
  console.log('PASS 20 scoped reads, two simultaneous approvals, one write and no replay on reload')
} finally {
  await app?.close()
  db.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
