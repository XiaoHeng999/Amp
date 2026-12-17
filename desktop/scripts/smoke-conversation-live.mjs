// Explicit paid smoke test using an isolated profile. Only the OS picker is replaced.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-dialog-'))
const workspace = mkdtempSync(join(tmpdir(),'Amp 对话-'))
const otherRoot = mkdtempSync(join(tmpdir(),'Amp 隔离-'))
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
const ask = (c,text)=>({requestId:crypto.randomUUID(),conversationId:c.id,branchId:c.branchId,
  expectedHead:c.headMessageId,revision:c.revision,intent:'chat',parts:[{kind:'text',text}]})
async function until(id,check) {
  for(let i=0;i<500;i++) {
    const s = await snapshot(id)
    if(check(s)) return s
    if(s.turns.some(t=>t.status==='failed')) throw new Error('Chat failed')
    await delay(100)
  }
  throw new Error('Conversation timeout')
}
async function answer(id) {
  const s = await until(id,s=>s.turns.at(-1)?.status==='done')
  return s.messages.at(-1).parts[0].text
}
try {
  await open()
  assert.equal((await api('conversation.models')).models[0].provider,'deepseek')
  const b = await create('独立会话')
  const button = name=>page.getByRole('button',{name,exact:true})
  await button('打开对话').click()
  await button('新建对话').click()
  await page.locator('.chat-items button').nth(1).waitFor({state:'attached'})
  const a = (await api('conversation.list')).conversations.find(c=>c.id!==b.id)
  const token = String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10,'0')
  const first = ask(a,'请记住本次十位数字代号 '+token+'。只回复“已记住”。')
  await page.getByLabel('对话输入').fill(first.parts[0].text)
  const input=page.getByLabel('对话输入')
  await input.dispatchEvent('compositionstart')
  await input.press('Enter')
  await input.dispatchEvent('compositionend')
  assert.equal((await snapshot(a.id)).messages.length,0)
  await input.fill(first.parts[0].text)
  await input.press('Enter')
  await page.locator('.chat-log').getByText(first.parts[0].text,{exact:true}).waitFor()
  assert.equal(await page.getByLabel('对话输入').inputValue(),'')
  db = new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  first.requestId = db.prepare('SELECT request_id FROM turns WHERE conversation_id=?').get(a.id).request_id
  db.close()
  db = undefined
  const [one,two] = await Promise.all([api('turn.submit',first),api('turn.submit',first)])
  assert.deepEqual(one,two)
  assert.deepEqual((await api('conversation.receipt',{requestId:first.requestId})).receipt,one)
  await assert.rejects(api('turn.submit',{...first,parts:[{kind:'text',text:'其他'}]}),/REQUEST_CONFLICT/)
  const active = await until(a.id,s=>s.turns[0].status==='running')
  assert.equal((await snapshot(b.id)).messages.length,0)
  await api('turn.submit',ask(active.conversation,'请逐字原样输出我给你的十位数字代号，只输出数字。'))
  assert.ok((await answer(a.id)).includes(token))
  await button('关闭对话').click()
  await button('打开对话').click()
  await page.locator('.chat-log article[data-role="assistant"]').last().getByText(token,{exact:false}).waitFor()
  await button('关闭对话').click()
  const events = (await api('conversation.events',{conversationId:a.id,after:0,limit:100})).events
  assert.ok(events.some(e=>e.kind==='message.delta'))
  assert.equal(events.filter(e=>e.kind==='model.started').length,2)
  await api('turn.submit',ask(b,'本次代号是什么？如果没有给过你代号，只输出 NONE。'))
  assert.ok((await answer(b.id)).includes('NONE'))
  console.log('PASS duplicate receipt, serial chat, stream and isolation')
  const interrupted = await create('强退')
  await api('turn.submit',ask(interrupted,'写一篇1500字的中文游记，直接开始正文。'))
  const partial = await until(interrupted.id,s=>s.messages.some(m=>m.state==='streaming' && m.parts[0].text))
  const {health} = await page.evaluate(()=>window.amp.getHostStatus())
  process.kill(health.pid,'SIGKILL')
  await app.close()
  await open()
  const saved = await snapshot(interrupted.id)
  assert.equal(saved.turns[0].status,'interrupted')
  assert.equal(saved.messages.at(-1).state,'partial')
  assert.ok(saved.messages.at(-1).parts[0].text.startsWith(partial.messages.at(-1).parts[0].text))
  await api('turn.submit',ask((await snapshot(a.id)).conversation,'请逐字原样输出我给你的十位数字代号，只输出数字。'))
  assert.ok((await answer(a.id)).includes(token))
  db = new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get().n,5)
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls WHERE output_tokens>0 AND run_id IS NULL').get().n,4)
  for (const table of ['tasks','actions','artifacts']) assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0)
  await button('打开对话').click()
  await page.locator('.chat-log article[data-role="assistant"]').last().getByText(token,{exact:false}).waitFor()
  await page.getByLabel('对话输入').fill('请写一篇两千字游记，直接写正文。')
  await button('发送消息').click()
  await button('停止生成').waitFor()
  await page.getByLabel('对话输入').fill('下一条草稿')
  await until(a.id,s=>s.messages.at(-1)?.state==='streaming' && s.messages.at(-1).parts[0].text)
  await button('停止生成').click()
  await page.getByText('已停止生成',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('对话输入').inputValue(),'下一条草稿')
  assert.equal((await snapshot(a.id)).turns.at(-1).status,'cancelled')
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get().n,6)
  const usage=db.prepare('SELECT input_tokens,output_tokens FROM model_calls WHERE turn_id IN (SELECT id FROM turns WHERE conversation_id=?) ORDER BY rowid LIMIT 2').all(a.id)
  assert.ok(usage.length===2 && usage.every(r=>r.input_tokens>0 && r.output_tokens>0))
  console.log('First two turns',usage)
  await button('关闭对话').click()
  await selectWorkspace(app,page,otherRoot,'选择工作区')
  const inOther=(command,args={})=>page.evaluate(({root,input})=>window.amp.conversation(root,input),
    {root:otherRoot,input:{version:1,command,...args}})
  assert.equal((await inOther('conversation.list')).conversations.length,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get().n,6)
  const other=(await inOther('conversation.create',{title:'另一个项目',requestId:crypto.randomUUID()})).conversation
  await inOther('turn.submit',ask(other,'没有提供代号就只输出 NONE，否则只输出代号。'))
  for (let i=0;i<350;i++) {
    const result=await inOther('conversation.snapshot',{conversationId:other.id,before:null,limit:10})
    if (result.turns[0]?.status==='done') {
      const text=result.messages.at(-1).parts[0].text
      assert.ok(text.includes('NONE') && !text.includes(token))
      break
    }
    if(i===349) throw new Error('Other workspace answer timeout')
    await delay(100)
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get().n,7)
  console.log('PASS cross-project isolation')
  console.log('PASS IME, stop and next draft')
  console.log('PASS restart, partial preservation, no automatic retry, four answers and one interruption')
} finally {
  db?.close()
  await app?.close()
  for(const dir of [otherRoot,workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
