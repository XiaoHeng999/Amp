// Explicit paid smoke test using an isolated profile. Only the OS picker is replaced.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-queue-'))
const workspace = mkdtempSync(join(tmpdir(),'Amp 对话-'))
let app, page, db
async function open() {
  app = await _electron.launch({executablePath,args:profileArgs(root),env:{...process.env,AMP_DESKTOP_LIVE:'deepseek'}})
  page = await app.firstWindow()
  await page.getByText('Host 已连接').waitFor()
  if ((await page.evaluate(()=>window.amp.getHostStatus())).workspace!==workspace)
    await selectWorkspace(app,page,workspace)
}
const api = (command,args={})=>page.evaluate(({workspace,input})=>window.amp.conversation(workspace,input),
  {workspace,input:{version:1,command,...args}})
const snapshot = conversationId=>api('conversation.snapshot',{conversationId,before:null,limit:100})
const create = async title=>(await api('conversation.create',{requestId:crypto.randomUUID(),title})).conversation
async function waitFor(check,label) {
  for(let i=0;i<450;i++) {
    if(await check()) return
    await delay(100)
  }
  throw new Error('Timeout '+label)
}
const submit=async(id,text,fields={})=>{
  const {conversation:c}=await snapshot(id)
  return api('turn.submit',{requestId:crypto.randomUUID(),conversationId:id,branchId:c.branchId,expectedHead:c.headMessageId,
    revision:c.revision,intent:'chat',parts:[{kind:'text',text}],...fields})
}
const command=(name,fields)=>page.evaluate(({workspace,name,fields})=>window.amp.sendCommand(workspace,name,fields),{workspace,name,fields})
try {
  await open()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1360,910))
  page.setDefaultTimeout(10000)
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await click('打开对话')
  await click('新建对话')
  const input=page.getByLabel('对话输入')
  await input.fill('写一篇一千五百字的科幻小说，直接开始正文。')
  await click('发送消息')
  await page.getByRole('button',{name:'停止生成'}).waitFor()
  db=new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec('PRAGMA busy_timeout=5000')
  const count=()=>db.prepare('SELECT count(*) n FROM model_calls').get().n
  const id=db.prepare('SELECT conversation_id FROM turns').get().conversation_id
  await page.emulateMedia({colorScheme:'dark'})
  await page.getByLabel('对话工作模式').selectOption('studio')
  for(const text of ['第一条追加','第二条追加']) {
    await input.fill(text)
    await click('加入队列')
    await page.locator('.chat-queue').getByText(text,{exact:true}).waitFor()
  }
  await click('前移')
  await waitFor(async()=>await page.locator('.chat-queue span').first().innerText()==='第二条追加','move')
  await page.locator('.chat-queue').getByRole('button',{name:'撤回'}).first().click()
  await waitFor(async()=>await page.locator('.chat-queue span').count()===1,'withdraw')
  await click('编辑')
  await page.getByLabel('编辑排队消息').fill('只输出 QUEUE_OK')
  await click('保存编辑')
  await page.locator('.chat-queue').getByText('只输出 QUEUE_OK').waitFor()
  await input.fill('未发草稿')
  await waitFor(()=>db.prepare("SELECT 1 FROM conversation_events WHERE kind='message.delta'").get(),'stream')
  await click('停止生成')
  await page.getByRole('button',{name:'按当前上下文继续'}).waitFor()
  assert.equal(await input.inputValue(),'未发草稿')
  assert.equal(count(),1)
  await click('按当前上下文继续')
  await waitFor(async()=>(await snapshot(id)).turns.some(t=>t.status==='done'),'confirmation')
  assert.equal(count(),2)
  assert.equal(db.prepare("SELECT count(*) n FROM turns WHERE outcome='WITHDRAWN'").get().n,1)
  console.log('PASS live queue, reorder, withdraw, edit, cancellation, explicit continuation')
  const c=await create('前置交付')
  const plan=await submit(c.id,'两步交付',{intent:'plan',steps:[
    {goal:'提交文件，内容只包含 A',target:'a.md',after:0},
    {goal:'提交文件，内容仅为补充指导指定的代号',target:'b.md',after:1},
    {goal:'标题尚未提供，第一步必须使用 ask_user 询问标题，禁止自行编造。',target:'question.md',after:0}]})
  await submit(c.id,'创建任务',{intent:'execute',launch:{planId:plan.accepted.turnId,positions:[1,2,3]}})
  const [a,b,q]=db.prepare('SELECT task_id FROM plan_work ORDER BY position').all()
  await api('work.schedule',{taskId:b.task_id,enable:true})
  const guidance={taskId:b.task_id,requestId:crypto.randomUUID(),text:'代号为 AMP732，文件内容只写 AMP732'}
  await api('work.guide',guidance)
  await command('task.start',{taskId:a.task_id})
  const action=task=>db.prepare('SELECT * FROM actions WHERE task_id=?').get(task.task_id)
  await waitFor(()=>action(a),'first approval')
  assert.equal(action(b),undefined)
  await command('action.approve',{actionId:action(a).id})
  await waitFor(()=>action(b),'second approval')
  await api('work.guide',guidance)
  assert.equal(action(b).status,'pending')
  assert.ok(!existsSync(join(workspace,'b.md')))
  assert.equal(db.prepare("SELECT count(*) n FROM task_events WHERE kind='guidance.applied'").get().n,1)
  assert.ok(Buffer.from(db.prepare('SELECT content FROM snapshots WHERE id=?').get(action(b).proposed_id).content).toString().includes('AMP732'))
  console.log('PASS verified dependency, single steering receipt and fresh approval required')
  await command('task.start',{taskId:q.task_id})
  const question=db.prepare("SELECT id FROM questions WHERE status='open'").get()
  assert.ok(question)
  const crash=await create('中断')
  await submit(crash.id,'写一千五百字游记，直接开始正文。')
  await waitFor(()=>db.prepare("SELECT 1 FROM conversation_events WHERE conversation_id=? AND kind='message.delta'").get(crash.id),'crash stream')
  await submit(crash.id,'不应自动执行')
  const parallel=await create('独立对话')
  await submit(parallel.id,'请只答 OK')
  await waitFor(async()=>(await snapshot(parallel.id)).turns[0].status==='done','parallel response')
  assert.equal((await snapshot(crash.id)).turns[0].status,'running')
  const before=count()
  const {health}=await page.evaluate(()=>window.amp.getHostStatus())
  process.kill(health.pid,'SIGKILL')
  await app.close()
  await open()
  assert.deepEqual((await snapshot(crash.id)).turns.map(t=>t.outcome),['RESULT_UNKNOWN','NOT_STARTED'])
  assert.equal(action(b).status,'pending')
  assert.equal(action(b).attempt_count,0)
  assert.equal(db.prepare('SELECT status FROM questions WHERE id=?').get(question.id).status,'open')
  assert.equal(count(),before)
  console.log('PASS concurrent reply, killed Host retains pending question and approval and separates unknown from unstarted')
} finally {
  db?.close()
  await app?.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
