import type { Page } from 'playwright-core'
import assert from 'node:assert/strict'

export async function acceptInParallel(page:Page, workspace:string) {
  const created = await page.evaluate(root => window.amp.conversation(root,
    {version:1,command:'conversation.create',requestId:'create',title:'隔天继续'}),workspace)
  assert.ok(created.kind==='created')
  const {id,branchId} = created.conversation
  const replies = await page.evaluate(({workspace,id,branchId}) => {
    const send = () => window.amp.conversation(workspace,{version:1,command:'turn.submit',requestId:'turn1',
      conversationId:id,branchId,expectedHead:null,revision:0,intent:'chat',parts:[{kind:'text',text:'保留我的原话'}]})
    return Promise.all([send(),send()])
  },{workspace,id,branchId})
  assert.equal(replies[0].kind,'accepted')
  assert.deepEqual(replies[0],replies[1])
  await assert.rejects(page.evaluate(({workspace,id,branchId}) => window.amp.conversation(workspace,
    {version:1,command:'turn.submit',requestId:'new',conversationId:id,branchId,expectedHead:null,revision:0,
      intent:'chat',parts:[{kind:'text',text:'stale'}]}),{workspace,id,branchId}),/HEAD_CHANGED/)
  return id
}

export async function checkAfterRestart(page:Page, workspace:string, id:string) {
  const {snapshot,events,receipt} = await page.evaluate(async ({workspace,id}) => {
    const snapshot = await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:10})
    const events = await window.amp.conversation(workspace,{version:1,command:'conversation.events',conversationId:id,after:1,limit:10})
    const receipt = await window.amp.conversation(workspace,{version:1,command:'conversation.receipt',requestId:'turn1'})
    return {snapshot,events,receipt}
  },{workspace,id})
  assert.ok(snapshot.kind==='snapshot' && events.kind==='events' && receipt.kind==='receipt' && receipt.receipt?.kind==='accepted')
  assert.equal(snapshot.messages.length,1)
  assert.deepEqual(snapshot.messages[0]?.parts,[{kind:'text',text:'保留我的原话'}])
  assert.equal(snapshot.turns[0]?.status,'queued')
  assert.equal(receipt.receipt.accepted.messageId,snapshot.messages[0]?.id)
  assert.equal(events.events.length,1)
  assert.equal(events.cursor,snapshot.cursor)
}
