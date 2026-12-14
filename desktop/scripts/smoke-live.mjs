import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
// Explicitly invoked paid test. No credentials, screenshots or model text in the report.
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

const out = process.env.AMP_EVAL_EVIDENCE
if (!out || !process.env.DEEPSEEK_API_KEY) { console.error('BLOCKED: missing evidence directory or credential'); process.exit(2) }
const root = mkdtempSync(join(tmpdir(),'amp-live-profile-'))
const workspace = mkdtempSync(join(process.env.AMP_TEST_WORKSPACE_PARENT || tmpdir(),'Amp 中文项目-'))
const report = { model:'deepseek-flash', status:'FAIL', stage:'launch' }
let db, app
try {
  const original = 'Spring workshop starts at 14:30.'
  writeFileSync(join(workspace,'source.txt'),original)
  app = await _electron.launch({ executablePath:resolve('desktop/release/linux-unpacked/amp-desktop'),
    args:['--user-data-dir='+root,'--no-sandbox'], env:{...process.env,AMP_DESKTOP_LIVE:'deepseek'} })
  const page = await app.firstWindow()
  const button = name => page.getByRole('button',{name,exact:true})
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  db = new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec('PRAGMA busy_timeout=3000')
  await page.reload()
  const create = async goal => {
    await page.getByLabel('目标',{exact:true}).fill(goal)
    await button('创建任务').click()
    await button('开始任务').waitFor()
    const id = await page.locator('code').textContent()
    await button('开始任务').click()
    return id
  }
  const count = (id, kind) => db.prepare('SELECT count(*) AS n FROM task_events WHERE task_id=? AND kind=?').get(id,kind).n
  report.stage='proposal'
  const id = await create('先读取 source.txt，原样复制到 summary.txt，不添加换行，提交文件提案。')
  report.taskId = id
  await button('批准并写入').waitFor({timeout:45000})
  const calls = count(id,'model.requested')
  const run = db.prepare('SELECT model_provider,model_id,input_tokens,output_tokens FROM runs JOIN steps ON steps.id=runs.step_id WHERE steps.task_id=?').get(id)
  assert.equal(run.model_provider,'deepseek')
  assert.equal(run.model_id,report.model)
  assert.ok(run.input_tokens+run.output_tokens>0 && calls>0 && count(id,'tool.read')>0)
  Object.assign(report,{calls,run})
  report.stage='review'
  for (const mode of ['工作台','创作室','助手']) await button(mode).click()
  assert.equal(count(id,'model.requested'),calls)
  const action = db.prepare('SELECT * FROM actions WHERE task_id=?').get(id)
  assert.equal(action.target,'summary.txt')
  assert.equal(action.status,'pending')
  assert.equal(Buffer.from(db.prepare('SELECT content FROM snapshots WHERE id=?').get(action.proposed_id).content).toString(),original)
  assert.ok(!existsSync(join(workspace,'summary.txt')))
  await button('批准并写入').click()
  await button('版本 1 · summary.txt').waitFor()
  assert.equal(readFileSync(join(workspace,'summary.txt'),'utf8'),original)
  assert.equal(readFileSync(join(workspace,'source.txt'),'utf8'),original)
  assert.equal(db.prepare('SELECT attempt_count FROM actions WHERE id=?').get(action.id).attempt_count,1)
  report.approved = true
  report.stage='cancel'
  const next = await create('读取 source.txt，写一份 300 字的介绍，提议保存为 notes.txt。')
  report.cancelTaskId = next
  const until = Date.now()+10000
  while (!count(next,'model.requested') && Date.now()<until) await delay(10)
  if (!count(next,'model.requested')) { report.status='BLOCKED'; throw Error() }
  await button('工作台').click()
  await page.locator('.settings summary').click()
  await page.getByLabel('界面主题').selectOption('dark')
  await page.keyboard.press('Escape')
  await page.locator('html[data-theme=dark]').waitFor()
  await page.getByLabel('目标',{exact:true}).fill('下一项计划')
  report.themeDuringRun=true
  const initial = count(next,'model.requested')
  await button('取消任务').click()
  await page.locator('main').getByText('已取消',{exact:true}).waitFor()
  await delay(500)
  assert.equal(await page.getByLabel('目标',{exact:true}).inputValue(),'下一项计划')
  const cancel = db.prepare("SELECT seq FROM task_events WHERE task_id=? AND kind='task.cancelled'").get(next)
  report.cancelCalls = count(next,'model.requested')
  assert.equal(report.cancelCalls,initial)
  assert.equal(db.prepare("SELECT count(*) AS n FROM task_events WHERE task_id=? AND seq>? AND kind IN ('tool.read','action.pending','model.requested')").get(next,cancel.seq).n,0)
  assert.equal(db.prepare("SELECT runs.status FROM runs JOIN steps ON runs.step_id=steps.id WHERE steps.task_id=?").get(next).status,'cancelled')
  assert.ok(!existsSync(join(workspace,'notes.txt')))
  report.stage='done'
  report.status='PASS'
} catch (error) {
  report.error = error.name
  console.error(error.message.split('\n')[0].slice(0,180).replaceAll(process.env.DEEPSEEK_API_KEY,'[redacted]'))
  process.exitCode = report.status === 'BLOCKED' ? 2 : 1
} finally {
  console.log(report)
  writeFileSync(join(out,'desktop-live.json'),JSON.stringify(report,null,2))
  db?.close()
  await app?.close()
  for (const dir of [root,workspace]) rmSync(dir,{recursive:true,force:true})
}
