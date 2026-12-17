// Explicit paid smoke test using an isolated profile. Only the OS picker is replaced.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-branch-'))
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
try {
  await open()
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1290,870))
  page.setDefaultTimeout(13000)
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await click('打开对话')
  await click('新建对话')
  const input=page.getByLabel('对话输入')
  await input.waitFor()
  const c=(await api('conversation.list')).conversations[0]
  db=new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec('PRAGMA busy_timeout=5000')
  const count=()=>db.prepare('SELECT count(*) n FROM model_calls').get().n
  const done=async n=>{
    await waitFor(async()=>count()===n&&(await snapshot(c.id)).turns.at(-1)?.status==='done','turn '+n)
    const s=await snapshot(c.id)
    await page.locator('.chat-log [data-message="'+s.messages.at(-1).id+'"]').waitFor()
    await page.getByText('正在回答…',{exact:true}).waitFor({state:'hidden'})
    return s
  }
  const token=()=>String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10,'0')
  const old=token(),next=token()
  const prompt=code=>'记住代号 '+code+'。仅原样输出代号数字。'
  await input.fill(prompt(old))
  await click('发送消息')
  const original=await done(1)
  assert.ok(original.messages[1].parts[0].text.includes(old))
  await input.fill('保留原稿')
  const revisit=side=>page.locator('.revisit[data-side='+side+']').last().click()
  await revisit('user')
  await click('编辑历史消息')
  await page.getByLabel('编辑历史问题').fill('取消本次编辑')
  await click('取消编辑')
  await click('返回当前进度')
  assert.equal(await input.inputValue(),'保留原稿')
  assert.equal(count(),1)
  await revisit('user')
  await click('编辑历史消息')
  await page.getByLabel('编辑历史问题').fill(prompt(next))
  await click('编辑并重发')
  const edited=await done(2)
  assert.equal(edited.messages[0].originId,original.messages[0].id)
  assert.equal(edited.messages.length,2)
  assert.ok(edited.messages[1].parts[0].text.includes(next))
  await revisit('assistant')
  await click('重新生成')
  const candidate=await done(3)
  assert.equal(candidate.messages.length,2)
  assert.equal(candidate.messages[1].parentId,edited.messages[0].id)
  assert.ok(candidate.messages[1].candidates.every(item=>item.tokens>0))
  await revisit('assistant')
  await page.getByRole('button',{name:/候选 1 ·/}).click()
  const pick=page.getByLabel('切换对话分支')
  await waitFor(async()=>await pick.inputValue()===edited.conversation.branchId,'candidate switch')
  assert.equal(count(),3)
  const recall=async(n,code)=>{
    await input.fill('仅输出最初的十位代号数字。')
    await click('发送消息')
    assert.ok((await done(n)).messages.at(-1).parts[0].text.includes(code))
  }
  await recall(4,next)
  await pick.selectOption(c.branchId)
  await waitFor(async()=>await input.inputValue()==='保留原稿','draft restored')
  await pick.selectOption(candidate.conversation.branchId)
  await waitFor(async()=>await pick.inputValue()===candidate.conversation.branchId,'candidate branch')
  await revisit('assistant')
  await page.getByRole('button',{name:/候选 1 ·/}).click()
  await waitFor(async()=>await pick.inputValue()===edited.conversation.branchId,'earlier sibling')
  await page.getByText('只读回看',{exact:true}).waitFor()
  assert.equal(await page.locator('.chat-log article').count(),2)
  assert.equal((await snapshot(c.id)).messages.length,4)
  await click('返回当前进度')
  await pick.selectOption(c.branchId)
  await waitFor(async()=>await input.inputValue()==='保留原稿','restore again')
  await recall(5,old)
  await page.locator('.revisit[data-side=assistant]').first().click()
  await click('从这里继续')
  await waitFor(async()=>(await snapshot(c.id)).messages.length===2,'rewind')
  assert.equal(count(),5)
  assert.deepEqual(readdirSync(workspace),[])
  console.log('PASS branch edit, independent answers, candidate switching, rewind and zero writes')
  await submit(c.id,'只输出文件里的数字',{intent:'analyze',sources:['missing.txt']})
  await waitFor(async()=>(await snapshot(c.id)).turns.at(-1)?.outcome==='SOURCE_UNAVAILABLE','confirmed failure')
  await page.getByText(/回答失败/).first().waitFor()
  assert.equal(count(),5)
  writeFileSync(join(workspace,'missing.txt'),'3456')
  await revisit('assistant')
  await page.getByRole('button',{name:/重试本轮/}).click()
  assert.ok((await done(6)).messages.at(-1).parts[0].text.includes('3456'))
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get().n,0)
  console.log('PASS confirmed failure followed by one explicit paid retry')
  await input.fill('用约五百字写一个小故事，直接开始正文。')
  await click('发送消息')
  await waitFor(async()=>count()===7&&(await snapshot(c.id)).messages.at(-1).parts[0].text.length>0,'partial')
  await click('停止生成')
  await page.getByText('已停止生成',{exact:true}).waitFor()
  const partial=(await snapshot(c.id)).messages.at(-1)
  assert.equal(partial.state,'partial')
  await revisit('assistant')
  await click('继续生成')
  const resumed=await done(8)
  assert.deepEqual(resumed.messages.find(m=>m.id===partial.id),partial)
  assert.equal(resumed.messages.at(-2).originId,partial.id)
  assert.ok(resumed.messages.at(-1).parts[0].text.trim())
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get().n,0)
  console.log('PASS streaming interruption, preserved partial and one new continuation')
} finally {
  db?.close()
  await app?.close()
  for(const dir of [workspace,root]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
