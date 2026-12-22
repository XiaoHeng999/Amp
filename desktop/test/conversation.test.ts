import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { AmpBridge } from '../shared/host-status'

test('15.A02 sandbox preload rejects malformed messages and isolates unknown blocks', async () => {
  const fixture: unknown = JSON.parse(readFileSync(join(__dirname,'../../../contracts/examples/conversation.json'),'utf8'))
  assert.ok(fixture && typeof fixture === 'object' && 'snapshot' in fixture && 'events' in fixture)
  let response = fixture.snapshot
  let exposed: AmpBridge | undefined
  const contextBridge = {exposeInMainWorld(_name:string,api:AmpBridge) { exposed = api }}
  const ipcRenderer = {invoke: () => Promise.resolve(response)}
  runInNewContext(readFileSync(join(__dirname,'../electron/preload.js'),'utf8'),{
    exports:{}, require:(name:string) => { assert.equal(name,'electron'); return {contextBridge,ipcRenderer} }
  })
  assert.ok(exposed)
  const api = exposed
  const read = () => api.conversation('root',{version:1,command:'conversation.snapshot',conversationId:'c',before:null,limit:10})
  const snapshot = await read()
  assert.ok(snapshot.kind === 'snapshot')
  assert.equal(snapshot.messages[0]?.parts[1]?.kind,'unsupported')
  for (const patch of [{role:'owner'},{id:null},{parts:[{kind:'text',text:2}]}]) {
    response = {...snapshot,messages:[{...snapshot.messages[0],...patch}]}
    await assert.rejects(read(),/Invalid conversation/)
  }
  response={...snapshot,turns:[{id:'turn',status:'done',intent:'plan',sources:[],plan:{version:1,
    steps:[{goal:'draft',target:'src/config.py',after:0,patchDraft:true,submitForApproval:true,checkId:'training-rate'}]}}]}
  const plan=await read()
  assert.ok(plan.kind==='snapshot' && plan.turns[0]?.plan?.steps[0]?.checkId==='training-rate')
  assert.equal(plan.turns[0]?.plan?.steps[0]?.submitForApproval,true)
  const draft={candidateId:'candidate',version:1,digest:'a'.repeat(64),check:{version:1,attempt:2}}
  const item={taskId:'task',branchId:'branch',title:'a.txt',status:'waiting',blocked:false,position:1,
    messageId:'m',turnId:'t',planId:'p',reads:1,calls:1,elapsedMs:0,draft}
  response={kind:'work',items:[item]}
  const work=await read()
  assert.ok(work.kind==='work' && work.items[0]?.draft?.candidateId==='candidate')
  assert.equal(work.items[0]?.draft?.check?.attempt,2)
  response={kind:'work',items:[{...item,draft:{...draft,check:{version:1,attempt:3}}}]}
  await assert.rejects(read(),/Invalid conversation/)
  response={kind:'work',items:[{...item,draft:{...draft,digest:'bad'}}]}
  await assert.rejects(read(),/Invalid conversation/)
  const preview={kind:'draftDiff',candidateId:'c',version:1,diff:'-x\n+y\n',truncated:false,added:1,removed:1}
  response=preview
  assert.equal((await read()).kind,'draftDiff')
  response={...preview,truncated:true}
  await assert.rejects(read(),/Invalid conversation/)
  response = fixture.events
  assert.equal((await api.conversation('root',{version:1,command:'conversation.events',conversationId:'c',after:1,limit:1})).kind,'events')
}).catch((error:unknown) => {throw error})

import {applyDeltas} from '../shared/conversation-feed'
test('15.E09 duplicate deltas are harmless and gaps or expired cursors request a snapshot',()=>{
  const initial:Parameters<typeof applyDeltas>[0]={
    kind:'snapshot',cursor:5,conversation:{id:'c',title:'',branchId:'b',headMessageId:'m',revision:1,sourceTaskId:null},
    messages:[{id:'m',parentId:null,turnId:'t',role:'assistant',state:'streaming',callId:'a',seq:2,parts:[{kind:'text',text:'甲'}]}],
    turns:[],hasMore:false}
  const delta={kind:'message.delta',conversationId:'c',seq:6,turnId:'t',messageId:'m',callId:'a',offset:1,body:'乙'} as const
  const page={kind:'events',cursor:6,hasMore:false,events:[delta,delta]} as const
  const result=applyDeltas(initial,{...page,events:[...page.events]})
  assert.deepEqual(result?.messages[0]?.parts,[{kind:'text',text:'甲乙'}])
  assert.equal(applyDeltas(initial,{...page,events:[{...delta,seq:7},delta]}),null)
  assert.equal(applyDeltas(initial,{...page,events:[{...delta,offset:0}]}),null)
  assert.equal(applyDeltas(initial,{...page,events:[],cursor:2}),null)
}).catch((error:unknown)=>{throw error})
