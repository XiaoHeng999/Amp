import type { Page } from 'playwright-core'
import assert from 'node:assert/strict'

export async function acceptInParallel(page:Page, workspace:string) {
  const created = await page.evaluate(root => window.amp.conversation(root,
    {version:1,command:'conversation.create',requestId:'create',title:'隔天继续'}),workspace)
  assert.ok(created.kind==='created')
  const {id,branchId} = created.conversation
  const models = await page.evaluate(root=>window.amp.conversation(root,{version:1,command:'conversation.models'}),workspace)
  assert.deepEqual(models,{kind:'models',models:[]})
  await assert.rejects(page.evaluate(({workspace,id,branchId}) => {
    const send = () => window.amp.conversation(workspace,{version:1,command:'turn.submit',requestId:'turn1',
      conversationId:id,branchId,expectedHead:null,revision:0,intent:'chat',parts:[{kind:'text',text:'保留我的原话'}]})
    return Promise.all([send(),send()])
  },{workspace,id,branchId}),/MODEL_NOT_CONFIGURED/)
  await page.getByRole('button',{name:'打开对话'}).click()
  await page.getByText('未配置模型',{exact:false}).waitFor()
  await page.getByLabel('对话输入').fill('离线草稿')
  assert.ok(await page.getByRole('button',{name:'发送消息'}).isDisabled())
  await page.getByRole('button',{name:'关闭对话'}).click()
  return id
}

export async function checkAfterRestart(page:Page, workspace:string, id:string) {
  const {snapshot,events,receipt} = await page.evaluate(async ({workspace,id}) => {
    const snapshot = await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:10})
    const events = await window.amp.conversation(workspace,{version:1,command:'conversation.events',conversationId:id,after:1,limit:10})
    const receipt = await window.amp.conversation(workspace,{version:1,command:'conversation.receipt',requestId:'turn1'})
    return {snapshot,events,receipt}
  },{workspace,id})
  assert.ok(snapshot.kind==='snapshot' && events.kind==='events' && receipt.kind==='receipt')
  assert.equal(snapshot.conversation.id,id)
  assert.equal(snapshot.messages.length,0)
  assert.equal(receipt.receipt,null)
  assert.equal(events.events.length,0)
  assert.equal(events.cursor,snapshot.cursor)
  await page.getByRole('button',{name:'打开对话'}).click()
  assert.equal(await page.getByLabel('对话输入').inputValue(),'离线草稿')
  await page.getByRole('button',{name:'关闭对话'}).click()
}
