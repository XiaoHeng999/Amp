// Opt-in paid acceptance. Only temporary project fixtures are read or written.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync,realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root=mkdtempSync(join(tmpdir(),'amp-native-'))
const workspace=realpathSync(mkdtempSync(join(tmpdir(),'Amp 项目 空间-')))
const file=path=>join(workspace,path)
let app,db
try {
  app=await _electron.launch({executablePath,args:profileArgs(root),env:{...process.env,AMP_DESKTOP_LIVE:'deepseek'}})
  const page=await app.firstWindow()
  page.setDefaultTimeout(18000)
  await page.getByText('Host 已连接').waitFor()
  await selectWorkspace(app,page,workspace)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1370,890))
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const input=page.getByLabel('对话输入')
  await click('打开对话')
  await click('新建对话')
  db=new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec("PRAGMA busy_timeout=5000")
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n

  await input.waitFor()
  const api=(command,args={})=>page.evaluate(({workspace,request})=>window.amp.conversation(workspace,request),
    {workspace,request:{version:1,command,...args}})
  const c=(await api('conversation.list')).conversations[0]
  const steps=[
    {goal:'文件只有一行，它的内容是用户尚未提供的标题。第一步必须使用 ask_user 询问标题，禁止自行编造。如果已经收到回答，使用回答中的标题生成提案。',target:'question.md',after:0},
    {goal:'创建文件，只写一个单词 Hello。',target:'greeting.md',after:0}
  ]
  await api('turn.submit',{requestId:'save',conversationId:c.id,branchId:c.branchId,revision:0,expectedHead:null,
    intent:'plan',steps,parts:[{kind:'text',text:'保存并行计划'}]})
  await click('关闭对话')
  await click('打开对话')
  for(const i of [1,2]) await page.getByLabel('选择步骤 '+i).check()
  await click('确认创建所选任务')
  const rail=page.getByRole('complementary',{name:'项目执行'})
  const pick=path=>rail.locator('.work-list button').filter({hasText:path}).click()
  await pick('question.md')
  await click('启动此任务')
  await rail.getByLabel('回复',{exact:true}).fill('标题是 青色山脉')
  await rail.getByRole('button',{name:'提交回复'}).click()
  await rail.getByText('退回并重新规划').waitFor({timeout:45000})
  assert.equal(count('reply_receipts'),1)
  assert.equal(db.prepare("SELECT count(*) n FROM turn_tasks WHERE relation='continued'").get().n,1)
  assert.equal(count('actions'),1)
  await pick('greeting.md')
  await click('启动此任务')
  await rail.getByText('退回并重新规划').waitFor({timeout:45000})
  assert.equal(count('actions'),2)
  assert.equal(readdirSync(workspace).length,0)
  await pick('question.md')
  await rail.getByText('退回并重新规划').click()
  await rail.getByLabel('修订要求').fill('将标题改为蓝色山脉')
  await click('确认拒绝并起草修订')
  await page.waitForFunction(()=>document.querySelector('.chat-composer textarea')?.value.includes('蓝色山脉'))
  assert.equal(db.prepare("SELECT status FROM actions WHERE target='question.md'").get().status,'rejected')
  await pick('greeting.md')
  const bytes=Buffer.from(db.prepare("SELECT content FROM snapshots WHERE id=(SELECT proposed_id FROM actions WHERE target='greeting.md')").get().content)
  assert.equal(bytes.toString().trim(),'Hello')
  await rail.getByRole('button',{name:'批准并写入'}).click()
  await rail.getByText('完成 1 / 2 · 待处理 0 · 失败 1').waitFor()
  assert.deepEqual(readFileSync(file('greeting.md')),bytes)
  assert.ok(!existsSync(file('question.md')))
  assert.equal(count('model_calls'),0)
  console.log('PASS scoped model question, continuation, two approvals, permanent rejection, draft and partial completion')
} catch(error) {
  if(db) console.log(db.prepare('SELECT intent,status,outcome FROM turns').all(),db.prepare('SELECT status FROM tasks').all())
  throw error
} finally {
  db?.close()
  await app?.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
