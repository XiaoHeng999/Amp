// Explicit paid smoke test using an isolated profile. Only the OS picker is replaced.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-restore-'))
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
  page.setDefaultTimeout(20000)
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await click('打开对话')
  await click('新建对话')
  const input=page.getByLabel('对话输入')
  await input.waitFor()
  const c=(await api('conversation.list')).conversations[0]
  db=new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec('PRAGMA busy_timeout=5000')
  const first=join(workspace,'existing.md'),second=join(workspace,'new.md')
  const original=Buffer.from('original\r\n')
  writeFileSync(first,original)
  const plan=await submit(c.id,'两步交付',{intent:'plan',steps:[
    {goal:'覆盖原文件，内容只写 BLUE',target:'existing.md',after:0},
    {goal:'提交文件，内容只写 GREEN',target:'new.md',after:0}]})
  await submit(c.id,'创建任务',{intent:'execute',launch:{planId:plan.accepted.turnId,positions:[1,2]}})
  const tasks=db.prepare('SELECT task_id FROM plan_work ORDER BY position').all()
  assert.equal(tasks.length,2)
  for(const {task_id:taskId} of tasks) {
    await command('task.start',{taskId})
    const action=()=>db.prepare("SELECT id FROM actions WHERE task_id=? AND status='pending'").get(taskId)
    await waitFor(action,'approval')
    await command('action.approve',{actionId:action().id})
  }
  await waitFor(()=>existsSync(second),'delivery')
  const blue=readFileSync(first),green=readFileSync(second)
  assert.ok(blue.includes('BLUE')&&green.includes('GREEN'))
  const calls=()=>db.prepare("SELECT count(*) n FROM task_events WHERE kind='model.requested'").get().n
  const paid=calls()
  assert.ok(paid>=2)
  console.log('PASS DeepSeek deliveries',paid)
  await click('关闭对话')
  await click('打开对话')
  const rail=page.getByRole('complementary',{name:'项目执行'})
  const button=name=>rail.getByRole('button',{name,exact:true})
  const check=name=>rail.getByRole('checkbox',{name,exact:true}).check()
  const both=button('确认恢复所选文件 · 2')
  const verified=()=>waitFor(async()=>await rail.getByText('已复读核实',{exact:true}).count()===2,'two verified receipts')
  await button('文件检查点').click()
  await button('取消预览').click()
  assert.deepEqual(readFileSync(first),blue)
  assert.deepEqual(readFileSync(second),green)
  await button('文件检查点').click()
  await check('existing.md · V1')
  await check('new.md · V1')
  assert.ok(await both.isDisabled())
  await check('确认删除 new.md，保留恢复副本')
  await both.click()
  await verified()
  assert.deepEqual(readFileSync(first),original)
  assert.ok(!existsSync(second))
  console.log('PASS cancel, explicit deletion and rollback')
  await button('刷新检查点').click()
  await check('existing.md · V2')
  await check('new.md · 移除记录')
  await both.click()
  await verified()
  assert.deepEqual(readFileSync(first),blue)
  assert.deepEqual(readFileSync(second),green)
  await button('刷新检查点').click()
  await check('existing.md · V3')
  writeFileSync(first,'manual')
  await button('确认恢复所选文件 · 1').click()
  await rail.getByText('文件内容或身份已变化',{exact:true}).waitFor()
  assert.equal(readFileSync(first,'utf8'),'manual')
  assert.equal(calls(),paid)
  console.log('PASS redo, manual edit protected, no extra calls')
} finally {
  db?.close()
  await app?.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
