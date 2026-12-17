// One paid answer after resolving two real, locally approved artifacts.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { createTask } from '../../host/dist/src/tasks/task-service.js'
import { startRun } from '../../host/dist/src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../../host/dist/src/tools/actions.js'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-ref-'))
const workspace = realpathSync(mkdtempSync(join(tmpdir(),'Amp 报告-')))
let app
const db = openDatabase(root)
try {
  const task = createTask(db,workspace,'task','交付两份报告')
  mkdirSync(join(workspace,'docs'))
  for (const path of ['report.md','docs/report.md']) {
    const run = startRun(db,workspace,task.taskId,'test')
    const action = proposeAction(db,workspace,run.runId,path,Buffer.from('private'), 'user',new Date(Date.now()+60000).toISOString())
    approveAction(db,workspace,action.id,'user')
  }
  app = await _electron.launch({executablePath,args:profileArgs(root),env:{...process.env,AMP_DESKTOP_LIVE:'deepseek'}})
  const page = await app.firstWindow()
  const click = name=>page.getByRole('button',{name,exact:true}).click()
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  await page.getByTitle('交付两份报告',{exact:true}).click()
  await page.locator('main h1').waitFor()
  await click('打开对话')
  await click('关联当前任务')
  const input = page.getByLabel('对话输入')
  await input.fill('那份报告的路径是什么？')
  await click('发送消息')
  await page.getByRole('radio',{name:/docs/}).check()
  assert.equal(await page.getByRole('radio').count(),2)
  const count = ()=>db.prepare('SELECT count(*) AS n FROM model_calls').get().n
  assert.equal(count(),0)
  await input.fill('仅返回我选中的文件路径。')
  await click('发送消息')
  await page.locator('article[data-role="assistant"]').getByText('docs/report.md',{exact:false}).waitFor()
  await page.getByText('正在回答…').waitFor({state:'hidden'})
  assert.equal(count(),1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM actions').get().n,2)
  console.log('PASS two approved reports, no charge before selection, one DeepSeek answer')
} finally {
  await app?.close()
  db.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
