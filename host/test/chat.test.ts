import {readFileSync} from 'node:fs'
import {scheduleWork} from '../src/conversations/schedule.js'
import {guide,priorTaskInput,takeGuide} from '../src/conversations/guidance.js'
import { workFacts } from '../src/conversations/work.js'
import { workItems } from '../src/conversations/work.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { completionPolicy } from '../src/conversations/completion.js'

await test('15.B02 only complete, tool-free final answers can succeed',()=>{
  const content = [{type:'text',text:'答复'} as const]
  assert.equal(completionPolicy({stopReason:'stop',content}).outcome,'answered')
  for (const stopReason of ['error','toolUse','length','aborted','pending','deferred'] as const) {
    assert.notEqual(completionPolicy({stopReason,content}).status,'done')
  }
  assert.equal(completionPolicy({stopReason:'stop',content:[{type:'text',text:'  '}]}).outcome,'EMPTY_RESPONSE')
  assert.equal(completionPolicy({stopReason:'stop',content:[...content,{type:'toolCall',name:'write',id:'x',arguments:{}}]}).status,'failed')
})

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { writeConversation } from '../src/conversations/commands.js'
import { beginCall, endCall } from '../src/conversations/meter.js'
import type { TestContext } from 'node:test'

const config = {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:2} as const
function setup(t:TestContext) {
  const w = mkdtempSync(join(tmpdir(),'amp-chat-'))
  const db = openDatabase(w)
  t.after(()=>{db.close();rmSync(w,{recursive:true,force:true})})
  const created = writeConversation(db,w,{version:1,command:'conversation.create',requestId:'c',title:'chat'})
  assert.ok(created.kind==='created')
  const c = created.conversation
  const r = writeConversation(db,w,{version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,revision:0,
    expectedHead:null,requestId:'q',intent:'chat',parts:[{kind:'text',text:'第一条'}]})
  assert.ok(r.kind==='accepted')
  return {db,w,c,...r.accepted}
}

await test('15.B03 retry budget and per-provider usage survive failures',t=>{
  const {db,turnId} = setup(t)
  endCall(db,beginCall(db,turnId,config))
  const id = beginCall(db,turnId,{...config,model:'second'})
  endCall(db,id,{stopReason:'stop',usage:{input:4,cacheRead:1,cacheWrite:2,output:3,totalTokens:10,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}})
  endCall(db,id)
  assert.throws(()=>beginCall(db,turnId,config),/BUDGET_EXHAUSTED/)
  assert.deepEqual(db.prepare('SELECT * FROM model_calls ORDER BY attempt').all().map(r=>[r.model,r.stop_reason,r.input_tokens,r.output_tokens,r.cache_read_tokens,r.cache_write_tokens]),
    [['deepseek-flash','error',null,null,null,null],['second','stop',7,3,1,2]])
})

import { appendDelta, bindCall, finishAnswer, startAnswer } from '../src/conversations/stream.js'
import { readSnapshot, eventsAfter } from '../src/conversations/queries.js'

await test('15.B04 replay, gaps, Unicode offsets, provider switch and terminal fencing',t=>{
  const {db,w,c,turnId} = setup(t)
  const a = startAnswer(db,turnId)
  const one = beginCall(db,turnId,config)
  bindCall(db,a,one)
  assert.ok(appendDelta(db,a,one,0,'字📝'))
  assert.equal(appendDelta(db,a,one,0,'字📝'),false)
  assert.throws(()=>appendDelta(db,a,one,4,'later'),/DELTA_GAP/)
  assert.ok(appendDelta(db,a,one,3,'尾'))
  endCall(db,one)
  const two = beginCall(db,turnId,config)
  bindCall(db,a,two)
  assert.equal(appendDelta(db,a,one,0,'late'),false)
  assert.ok(appendDelta(db,a,two,0,'新'))
  const answer = completionPolicy({stopReason:'stop',content:[{type:'text',text:'新答复'}]})
  assert.ok(finishAnswer(db,a,answer))
  assert.equal(finishAnswer(db,a,answer),false)
  assert.equal(appendDelta(db,a,two,1,'late'),false)
  const page = readSnapshot(db,w,c.id,null,10)
  assert.deepEqual(page.messages[1]?.parts,[{kind:'text',text:'新答复'}])
  assert.equal(page.turns[0]?.outcome,'answered')
  assert.equal(eventsAfter(db,w,c.id,0,100).events.filter(e=>e.kind==='message.delta').length,3)
})

import { chatHistory } from '../src/conversations/context.js'
import { getConversation } from '../src/conversations/store.js'

await test('15.B05 lineage excludes other workspaces, siblings, future prompts and incomplete attempts',t=>{
  const {db,w,c,turnId} = setup(t)
  function queue(n:number) {
    const current = getConversation(db,w,c.id)
    const r = writeConversation(db,w,{version:1,command:'turn.submit',requestId:'follow-'+n,conversationId:c.id,branchId:c.branchId,
      revision:current.revision,expectedHead:current.headMessageId,intent:'chat',parts:[{kind:'text',text:'follow '+n}]})
    assert.ok(r.kind==='accepted')
    return r.accepted.turnId
  }
  const a = startAnswer(db,turnId)
  const call=beginCall(db,turnId,config)
  bindCall(db,a,call)
  endCall(db,call,{stopReason:'stop',usage:{input:4,cacheRead:1,cacheWrite:2,output:3,totalTokens:10,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}})
  finishAnswer(db,a,{status:'done',outcome:'answered',text:'secret'})
  const failed = startAnswer(db,queue(2))
  finishAnswer(db,failed,{status:'failed',outcome:'MODEL_ERROR',text:'not confirmed'})
  const next = startAnswer(db,queue(3))
  queue(4)
  const history = chatHistory(db,w,next,config)
  assert.deepEqual(history.map(m=>m.role),['user','assistant','user'])
  assert.deepEqual(history[1]?.content,[{type:'text',text:'secret'}])
  const reply=history[1]
  assert.ok(reply?.role==='assistant')
  const {input,cacheRead,cacheWrite,totalTokens}=reply.usage
  assert.deepEqual([input,cacheRead,cacheWrite,totalTokens],[4,1,2,10])
  assert.equal(history[2]?.content,'follow 3')
  assert.throws(()=>chatHistory(db,'other',next,config),/NOT_FOUND/)
  db.prepare('UPDATE messages SET parent_id=NULL WHERE turn_id=? AND role=?').run(next.turnId,'user')
  assert.equal(chatHistory(db,w,next,config).length,1)
})

import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import type { Submit } from '../../contracts/conversation.js'

await test('15.B06 ask before selecting a report and consume the scoped choice once',t=>{
  const {db,w,c} = setup(t)
  const task = createTask(db,w,'task','reports')
  mkdirSync(join(w,'docs'))
  for (const path of ['report.md','docs/report.md']) {
    const run = startRun(db,w,task.taskId,'test')
    const action = proposeAction(db,w,run.runId,path,Buffer.from('private'), 'user',new Date(Date.now()+60000).toISOString())
    approveAction(db,w,action.id,'user')
  }
  const link = writeConversation(db,w,{command:'conversation.continue',version:1,requestId:'link',taskId:task.taskId})
  assert.ok(link.kind==='created')
  const send = (requestId:string,conversationId:string,replyTo?: Submit['replyTo'])=>{
    const h = getConversation(db,w,conversationId)
    return writeConversation(db,w,{command:'turn.submit',version:1,conversationId,branchId:h.branchId,
      requestId,expectedHead:h.headMessageId,revision:h.revision,intent:'chat',parts:[{kind:'text',text:'那份报告'}],...(replyTo?{replyTo}:{})})
  }
  const id = link.conversation.id
  send('ask',id)
  const q = readSnapshot(db,w,id,null,10).turns[0]?.question
  assert.ok(q && q.options.length===2 && q.options[0])
  assert.equal(db.prepare('SELECT count(*) AS n FROM model_calls').get()?.n,0)
  const choice = {questionId:q.id,artifactId:q.options[0].artifactId}
  assert.throws(()=>send('wrong',c.id,choice),/INVALID_CHOICE/)
  const r = send('choice',id,choice)
  assert.ok(r.kind==='accepted')
  assert.throws(()=>send('again',id,choice),/INVALID_CHOICE/)
  const history = chatHistory(db,w,startAnswer(db,r.accepted.turnId),config)
  assert.ok(JSON.stringify(history.at(-1)?.content).includes(q.options[0].digest))
  assert.ok(!JSON.stringify(history).includes('private'))
})

import { startHost } from '../src/server.js'

await test('15.B07 unconfigured Host keeps history accessible without accepting a charge',async t=>{
  const dataDir = mkdtempSync(join(tmpdir(),'amp-offline-'))
  const host = await startHost({port:0,dataDir})
  t.after(async()=>{await host.close();rmSync(dataDir,{recursive:true,force:true})})
  const post = (command:string,args={})=>fetch(host.url+'/conversations',{method:'POST',
    headers:{'x-amp-workspace':'test','Content-Type':'application/json'},body:JSON.stringify({version:1,command,...args})})
  assert.deepEqual(await (await post('conversation.models')).json(),{kind:'models',models:[]})
  const {conversation} = await (await post('conversation.create',{requestId:'c',title:'chat'})).json() as {conversation:{id:string;branchId:string}}
  const response = await post('turn.submit',{conversationId:conversation.id,branchId:conversation.branchId,
    expectedHead:null,revision:0,requestId:'q',intent:'chat',parts:[{kind:'text',text:'test'}]})
  assert.equal(response.status,422)
  assert.deepEqual(await response.json(),{code:'MODEL_NOT_CONFIGURED'})
  assert.deepEqual(await (await post('conversation.receipt',{requestId:'q'})).json(),{kind:'receipt',receipt:null})
  assert.equal((await post('conversation.snapshot',{conversationId:conversation.id,before:null,limit:10})).status,200)
})

import { recoverChat } from '../src/conversations/worker.js'

await test('15.B08 restart preserves partial answers and interrupts pending work exactly once',t=>{
  const {db,w,c,turnId,messageId} = setup(t)
  const second = writeConversation(db,w,{version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,
    expectedHead:messageId,revision:1,requestId:'next',intent:'chat',parts:[{kind:'text',text:'第二条'}]})
  assert.ok(second.kind==='accepted')
  const turn = startAnswer(db,turnId)
  assert.throws(()=>startAnswer(db,second.accepted.turnId),/TURN_BUSY/)
  const call = beginCall(db,turnId,config)
  bindCall(db,turn,call)
  appendDelta(db,turn,call,0,'收到一半')
  recoverChat(db)
  recoverChat(db)
  assert.equal(db.prepare('SELECT stop_reason FROM model_calls').get()?.stop_reason,'interrupted')
  assert.equal(db.prepare("SELECT count(*) AS n FROM conversation_events WHERE kind='turn.finished'").get()?.n,2)
  assert.equal(db.prepare("SELECT count(*) AS n FROM turns WHERE status='interrupted'").get()?.n,2)
  assert.equal(db.prepare("SELECT text FROM message_parts p JOIN messages m ON m.id=p.message_id WHERE state='partial'").get()?.text,'收到一半')
})

await test('15.C02/C09 workspace-scoped edits and literal search preserve archived messages',async t=>{
  const dataDir = mkdtempSync(join(tmpdir(),'amp-organize-'))
  const {db,w,c} = setup(t)
  // Keep the test host independent of the open fixture connection.
  const { backup } = await import('node:sqlite')
  await backup(db,join(dataDir,'amp.sqlite'))
  const host = await startHost({port:0,dataDir})
  t.after(async()=>{await host.close();rmSync(dataDir,{recursive:true,force:true})})
  const post = (command:string,args={},workspace=w)=>fetch(host.url+'/conversations',{method:'POST',
    headers:{'x-amp-workspace':workspace},body:JSON.stringify({version:1,command,...args})})
  const edit = (change:object,workspace=w)=>post('conversation.edit',{conversationId:c.id,change},workspace)
  assert.equal((await edit({title:'new'},'elsewhere')).status,404)
  assert.equal((await edit({title:' '})).status,400)
  assert.equal((await edit({title:'new'})).status,200)
  assert.deepEqual(await (await edit({pinned:true})).json(),{kind:'list',conversations:[{...getConversation(db,w,c.id),title:'new',pinned:true}]})
  const search = async (workspace=w)=> (await post('conversation.search',{text:'第一条'},workspace)).json() as Promise<{hits:unknown[]}>
  assert.equal((await search('other')).hits.length,0)
  assert.equal((await search()).hits.length,1)
  await edit({archived:true})
  assert.equal((await search()).hits.length,0)
  await edit({archived:false})
  assert.equal((await search()).hits.length,1)
})

import { stopChat } from '../src/conversations/worker.js'
await test('15.C06 stop is scoped, terminal and idempotent even with late deltas',t=>{
  const {db,w,c,turnId}=setup(t)
  const turn=startAnswer(db,turnId)
  const call=beginCall(db,turnId,config)
  bindCall(db,turn,call)
  stopChat(db,'foreign',c.id,turnId)
  assert.ok(appendDelta(db,turn,call,0,'片段'))
  stopChat(db,w,c.id,turnId)
  stopChat(db,w,c.id,turnId)
  assert.throws(()=>beginCall(db,turnId,config),/TURN_CLOSED/)
  assert.ok(!appendDelta(db,turn,call,2,'迟到'))
  assert.ok(!finishAnswer(db,turn,{status:'failed',outcome:'ERROR',text:''}))
  const s=readSnapshot(db,w,c.id,null,10)
  assert.equal(s.turns[0]?.status,'cancelled')
  assert.deepEqual(s.messages.at(-1)?.parts,[{kind:'text',text:'片段'}])
})

import { linkSync,writeFileSync } from 'node:fs'
import { browse,collectSources,evidence,readSource } from '../src/conversations/project.js'
import { parseConversationRequest } from '../src/conversations/protocol.js'
await test('15.D01 explicit read scope rejects untrusted paths, aliases and oversized files, saves evidence only',async t=>{
  const {db,w,c,turnId}=setup(t)
  writeFileSync(join(w,'report.md'),'收入120')
  writeFileSync(join(w,'.env'),'secret')
  writeFileSync(join(w,'large.txt'),Buffer.alloc(32769))
  writeFileSync(join(w,'bin.txt'),Buffer.from([0,1]))
  linkSync(join(w,'.env'),join(w,'alias.txt'))
  for (const path of ['../report.md','C:/report.md','.env','file:stream','large.txt','bin.txt','alias.txt'])
    await assert.rejects(readSource(w,path))
  assert.ok(!(await browse(w,'')).some(f=>f.name==='.env'))
  const request={version:1,command:'turn.submit',intent:'chat',requestId:'new',conversationId:c.id,branchId:c.branchId,
    revision:0,expectedHead:null,parts:[{kind:'text',text:'分析'}],sources:['report.md']}
  assert.throws(()=>parseConversationRequest(request))
  assert.throws(()=>parseConversationRequest({...request,intent:'analyze',sources:['../report.md']}))
  db.prepare("UPDATE turns SET intent='analyze' WHERE id=?").run(turnId)
  db.prepare("INSERT INTO turn_inputs(turn_id,path) VALUES(?,'report.md')").run(turnId)
  startAnswer(db,turnId)
  assert.deepEqual(await collectSources(db,w,turnId),[{path:'report.md',text:'收入120'}])
  assert.equal(evidence(db,turnId)[0]?.digest.length,64)
  assert.ok(!JSON.stringify(readSnapshot(db,w,c.id,null,10)).includes('收入120'))
})

import { parseSteps } from '../src/conversations/plans.js'
await test('15.D02 plans reject forward edges, path escapes and duplicate Windows targets',()=>{
  const a={goal:'review',target:'a.md',after:0}
  const b={goal:'summarize',target:'b.md',after:1}
  assert.deepEqual(parseSteps([a,b]),[a,b])
  for(const rows of [[b,a],[a,{...b,after:2}],[a,{...b,target:'A.md'}],[{...a,target:'../bad'}]])
    assert.throws(()=>parseSteps(rows),/INVALID_PLAN/)
})

import { workScope } from '../src/conversations/plans.js'
import { piReadTool,piProposeTool } from '../src/pi-tools.js'
import { executeStart } from '../src/tasks/execute-start.js'
import { getTask } from '../src/tasks/task-service.js'

await test('15.D03 atomic selected work checks dependencies, project sources and exact proposal targets',async t=>{
  const {db,w,c,turnId}=setup(t)
  finishAnswer(db,startAnswer(db,turnId),completionPolicy({stopReason:"stop",content:[{type:"text",text:"ok"}]}))
  const steps=[{goal:'a',target:'a.md',after:0},{goal:'b',target:'b.md',after:1},{goal:'c',target:'c.md',after:0}]
  const make=(requestId:string):Submit=>{
    const h=getConversation(db,w,c.id)
    return {version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,requestId,
      expectedHead:h.headMessageId,revision:h.revision,intent:'plan',parts:[{kind:'text',text:'任务'}]}
  }
  const plan=writeConversation(db,w,{...make('save'),steps,sources:['source.txt']})
  assert.ok(plan.kind==='accepted')
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get()?.n,0)
  const launch=(positions:number[]):Submit=>({...make('launch'),intent:'execute',launch:{planId:plan.accepted.turnId,positions}})
  assert.throws(()=>writeConversation(db,w,launch([2])),/INVALID_PLAN/)
  assert.throws(()=>writeConversation(db,w,launch([1,9])),/INVALID_PLAN/)
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get()?.n,0)
  const request=launch([1,2])
  const accepted=writeConversation(db,w,request)
  assert.deepEqual(writeConversation(db,w,request),accepted)
  assert.ok(accepted.kind==='accepted')
  const tasks=db.prepare('SELECT task_id FROM turn_tasks WHERE turn_id=? ORDER BY rowid').all(accepted.accepted.turnId)
  assert.equal(tasks.length,2)
  const first=String(tasks[0]?.task_id)
  const second=getTask(db,w,String(tasks[1]?.task_id))
  assert.ok(second)
  assert.throws(()=>scheduleWork(db,w,first,'owner',true),/HEAD_CHANGED/)
  scheduleWork(db,w,second.id,'owner',true)
  assert.ok(workItems(db,w,c.id).find(i=>i.taskId===second.id)?.scheduled)
  scheduleWork(db,w,second.id,'owner',false)
  assert.equal(db.prepare('SELECT count(*) n FROM work_schedule').get()?.n,0)
  await assert.rejects(executeStart(db,w,second,{},'owner',true,config,[]),/TASK_NOT_READY/)
  assert.throws(()=>guide(db,'other',first,'invalid','invalid'),/HEAD_CHANGED/)
  guide(db,w,first,'保留空行','guide1')
  const run=startRun(db,w,first,'test')
  assert.equal(takeGuide(db,first,run.runId),'保留空行')
  guide(db,w,first,'保留空行','guide1')
  assert.throws(()=>guide(db,w,first,'不同要求','guide1'),/REQUEST_CONFLICT/)
  assert.equal(takeGuide(db,first,run.runId),null)
  guide(db,w,first,'来不及采纳','guide2')
  writeFileSync(join(w,'source.txt'),'first')
  const read=piReadTool(db,w,first,run.runId)
  await assert.rejects(async()=>read.execute('x',{path:'other.txt'}),/OUTSIDE_PLAN/)
  const permissions = new Set(['workspace.read'])
  const guarded = piReadTool(db,w,first,run.runId,undefined,()=>permissions)
  const pending = guarded.execute('revoked',{path:'source.txt'})
  permissions.clear()
  await assert.rejects(pending,/TOOL_FORBIDDEN/)
  const controller = new AbortController()
  const cancelled = read.execute('cancelled',{path:'source.txt'},controller.signal)
  controller.abort()
  await assert.rejects(cancelled,/RUN_NOT_ACTIVE/)
  assert.equal(db.prepare("SELECT count(*) n FROM task_events WHERE task_id=? AND kind='tool.read'").get(first)?.n,0)
  const input=await read.execute('x',{path:'source.txt'})
  assert.deepEqual(input.content,[{type:'text',text:JSON.stringify({path:'source.txt',text:'first',endsWithNewline:false})}])
  const propose=piProposeTool(db,w,run.runId,'owner')
  await assert.rejects(async()=>propose.execute('x',{path:'other.txt',content:'oops'}),/OUTSIDE_PLAN/)
  await propose.execute('x',{path:'a.md',content:'ok'})
  assert.equal(db.prepare("SELECT missed FROM work_guidance WHERE request_id='guide2'").get()?.missed,1)
  assert.equal(workScope(db,second.id)?.blocked,true)
  const sources=[{turnId:accepted.accepted.turnId,message:3}]
  assert.equal(workFacts(db,w,sources)[0]?.delivered,null)
  assert.deepEqual(workFacts(db,'foreign',sources),[])
  const follow=writeConversation(db,w,{...make('follow'),intent:'chat'})
  assert.ok(follow.kind==='accepted')
  const active=startAnswer(db,follow.accepted.turnId)
  const before=chatHistory(db,w,active,config)
  assert.doesNotMatch(JSON.stringify(before.slice(0,-1)),/已核实的任务状态/)
  const pendingState=before.at(-1)?.content
  assert.ok(typeof pendingState==='string')
  assert.match(pendingState,/"approval":"pending","delivered":null/)
  approveAction(db,w,String(db.prepare('SELECT id FROM actions').get()?.id),'owner')
  assert.equal(workScope(db,second.id)?.blocked,false)
  const facts=workFacts(db,w,sources)
  assert.deepEqual(facts.map(f=>f.messages),[[3],[3]])
  assert.equal(facts[0]?.delivered?.path,'a.md')
  assert.equal(facts[1]?.delivered,null)
  const after=chatHistory(db,w,active,config)
  assert.deepEqual(after.slice(0,-1),before.slice(0,-1))
  assert.ok(JSON.stringify(after.at(-1)?.content).includes(String(facts[0]?.delivered?.digest)))
  const items=workItems(db,w,c.id)
  assert.equal(items.length,2)
  assert.equal(items.find(i=>i.taskId===first)?.reads,1)
  assert.equal(items.find(i=>i.taskId===first)?.status,'completed')
  assert.deepEqual(items,workItems(db,w,c.id))
  assert.throws(()=>workItems(db,'elsewhere',c.id),/CONVERSATION_NOT_FOUND/)
})

import { waitForQuestion } from '../src/tasks/resume-service.js'
await test('15.D04 reply consumes a linked question and commits its turn and receipt only once',t=>{
  const {db,w,c}=setup(t)
  const task=createTask(db,w,'task-q','summary')
  const run=startRun(db,w,task.taskId,'test')
  const {questionId}=waitForQuestion(db,w,run.runId,'what?')
  const link=writeConversation(db,w,{version:1,command:'conversation.continue',taskId:task.taskId,requestId:'link-q'})
  assert.ok(link.kind==='created')
  const reply=(id:string):Submit=>{
    const h=getConversation(db,w,id)
    return {version:1,command:'turn.submit',intent:'execute',taskQuestion:questionId,requestId:'reply',conversationId:id,
      branchId:h.branchId,expectedHead:h.headMessageId,revision:h.revision,parts:[{kind:'text',text:'交付内容：正文'}]}
  }
  assert.throws(()=>writeConversation(db,w,reply(c.id)),/QUESTION_NOT_OPEN/)
  const request=reply(link.conversation.id)
  const result=writeConversation(db,w,request)
  assert.deepEqual(writeConversation(db,w,request),result)
  assert.equal(getTask(db,w,task.taskId)?.status,'completed')
  assert.equal(db.prepare("SELECT count(*) n FROM turn_tasks WHERE relation='continued'").get()?.n,1)
})

import { piQuestionTool } from '../src/pi-tools.js'
import { recoverInterruptedRuns } from '../src/tasks/resume-service.js'
await test('15.D04 model replies remain scoped, single-use and never fall into the fixed executor after a crash',async t=>{
  const {db,w,c,turnId}=setup(t)
  finishAnswer(db,startAnswer(db,turnId),{status:'done',outcome:'answered',text:'ok'})
  const make=(requestId:string):Submit=>{
    const h=getConversation(db,w,c.id)
    return {version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,requestId,
      expectedHead:h.headMessageId,revision:h.revision,intent:'execute',parts:[{kind:'text',text:'交付内容：测试'}]}
  }
  const plan=writeConversation(db,w,{...make('save'),intent:'plan',steps:[{goal:'a',target:'a.md',after:0}]})
  assert.ok(plan.kind==='accepted')
  writeConversation(db,w,{...make('launch'),launch:{planId:plan.accepted.turnId,positions:[1]}})
  const item=workItems(db,w,c.id)[0]
  assert.ok(item)
  const run=startRun(db,w,item.taskId,'test')
  guide(db,w,item.taskId,'保留空行','layout')
  assert.equal(takeGuide(db,item.taskId,run.runId),'保留空行')
  guide(db,w,item.taskId,'未被采纳','late')
  await piQuestionTool(db,w,run.runId).execute('ask',{question:'请给出标题'})
  const taskQuestion=String(db.prepare('SELECT id FROM questions').get()?.id)
  const answer={...make('answer'),taskQuestion}
  const accepted=writeConversation(db,w,answer)
  assert.deepEqual(writeConversation(db,w,answer),accepted)
  assert.equal(getTask(db,w,item.taskId)?.status,'running')
  assert.equal(db.prepare('SELECT count(*) n FROM runs').get()?.n,2)
  const resumed=String(db.prepare("SELECT id FROM runs WHERE status='running'").get()?.id)
  guide(db,w,item.taskId,'改为删除空行','correction')
  assert.deepEqual(priorTaskInput(db,item.taskId),[
    {guidance:'保留空行'},{text:'请给出标题',answer:'交付内容：测试'}
  ])
  assert.equal(takeGuide(db,item.taskId,resumed),'改为删除空行')
  assert.equal(takeGuide(db,item.taskId,resumed),null)
  assert.deepEqual(priorTaskInput(db,item.taskId),[
    {guidance:'保留空行'},{text:'请给出标题',answer:'交付内容：测试'},{guidance:'改为删除空行'}
  ])
  const secondPlan=writeConversation(db,w,{...make('plan2'),intent:'plan',steps:[{goal:'b',target:'b.md',after:0}]})
  assert.ok(secondPlan.kind==='accepted')
  writeConversation(db,w,{...make('launch2'),launch:{planId:secondPlan.accepted.turnId,positions:[1]}})
  const other=workItems(db,w,c.id).find(task=>task.taskId!==item.taskId)
  assert.ok(other)
  assert.deepEqual(priorTaskInput(db,other.taskId),[])
  const next=writeConversation(db,w,{...make('check'),intent:'chat'})
  assert.ok(next.kind==='accepted')
  const history=chatHistory(db,w,startAnswer(db,next.accepted.turnId),config)
  const state=history.at(-1)?.content
  assert.ok(typeof state==='string')
  assert.equal(state.match(/"step":1/g)?.length,2)
  assert.match(state,/"messages":\[\d+,\d+\]/)
  assert.equal(state.includes(item.taskId),false)
  assert.equal(history.filter(m=>m.content==='交付内容：测试').length,3)
  recoverInterruptedRuns(db)
  assert.equal(getTask(db,w,item.taskId)?.status,'failed')
  assert.equal(db.prepare('SELECT count(*) n FROM artifacts').get()?.n,0)
})

function enqueue(s:ReturnType<typeof setup>,text:string) {
  const {db,w,c}=s
  const b=db.prepare('SELECT revision,head_message_id FROM branches WHERE id=?').get(c.branchId)
  const result=writeConversation(db,w,{version:1,command:'turn.submit',conversationId:c.id,branchId:c.branchId,
    expectedHead:String(b?.head_message_id),revision:Number(b?.revision),requestId:text,intent:'chat',parts:[{kind:'text',text}]})
  assert.ok(result.kind==='accepted')
  return result.accepted.turnId
}

await test('15.E01 durable FIFO and exclusive claims',t=>{
  const s=setup(t)
  const {db,turnId}=s
  const second=enqueue(s,'第二条'),third=enqueue(s,'第三条')
  assert.throws(()=>startAnswer(db,third),/QUEUE_BLOCKED/)
  for(const id of [turnId,second,third]) {
    const turn=startAnswer(db,id)
    assert.throws(()=>startAnswer(db,id),/TURN_NOT_QUEUED/)
    assert.ok(db.prepare('SELECT owner FROM turn_queue WHERE turn_id=?').get(id)?.owner)
    finishAnswer(db,turn,completionPolicy({stopReason:'stop',content:[{type:'text',text:'好的'}]}))
  }
  assert.equal(db.prepare('SELECT count(*) n FROM turn_queue WHERE owner IS NOT NULL').get()?.n,0)
})

import {changeQueue} from '../src/conversations/queue.js'
await test('15.E02 queue changes serialize against claims and repair history',t=>{
  const s=setup(t), {db,w,c,turnId}=s
  const b=enqueue(s,'B'),d=enqueue(s,'D')
  const change=(id:string,op:import('../../contracts/conversation.js').QueueChange['op'])=>changeQueue(db,w,{
    version:1,command:'queue.change',op,conversationId:c.id,turnId:id,revision:getConversation(db,w,c.id).revision,text:'new'})
  change(b,'up')
  change(b,'pause')
  assert.throws(()=>startAnswer(db,b),/QUEUE_BLOCKED/)
  change(b,'edit')
  change(b,'resume')
  const a=startAnswer(db,b)
  assert.match(JSON.stringify(chatHistory(db,w,a,config)),/new/)
  assert.throws(()=>change(b,'withdraw'),/HEAD_CHANGED/)
  change(d,'withdraw')
  assert.throws(()=>startAnswer(db,d),/TURN_NOT_QUEUED/)
  finishAnswer(db,a,completionPolicy({stopReason:'stop',content:[{type:'text',text:'answer'}]}))
  assert.match(JSON.stringify(chatHistory(db,w,startAnswer(db,turnId),config)),/answer/)
})

await test('15.E03 cancelled predecessor requires explicit confirmation',t=>{
  const s=setup(t),{db,w,c,turnId}=s
  const next=enqueue(s,'next')
  finishAnswer(db,startAnswer(db,turnId),{status:'cancelled',outcome:'CANCELLED',text:''})
  assert.throws(()=>startAnswer(db,next),/QUEUE_BLOCKED/)
  changeQueue(db,w,{version:1,command:'queue.change',op:'confirm',turnId:next,conversationId:c.id,revision:2})
  assert.equal(startAnswer(db,next).turnId,next)
})

await test('15.E10 reopen separates paid unknown from untouched queue and preserves pending questions and approvals',t=>{
  const s=setup(t),{db,w,turnId}=s
  const queued=enqueue(s,'never dispatched')
  const active=startAnswer(db,turnId)
  bindCall(db,active,beginCall(db,turnId,config))
  const questionTask=createTask(db,w,'waiting','clarify')
  const question=waitForQuestion(db,w,startRun(db,w,questionTask.taskId,'ask').runId,'which?')
  const pendingTask=createTask(db,w,'pending','file')
  const run=startRun(db,w,pendingTask.taskId,'write')
  const pending=proposeAction(db,w,run.runId,'pending.txt',Buffer.from('new'),'owner',new Date(Date.now()+60000).toISOString())
  const reopened=openDatabase(w)
  try {
    recoverChat(reopened)
    recoverChat(reopened)
    assert.equal(reopened.prepare('SELECT outcome FROM turns WHERE id=?').get(turnId)?.outcome,'RESULT_UNKNOWN')
    assert.equal(reopened.prepare('SELECT outcome FROM turns WHERE id=?').get(queued)?.outcome,'NOT_STARTED')
    assert.equal(reopened.prepare('SELECT count(*) n FROM model_calls').get()?.n,1)
    assert.equal(reopened.prepare('SELECT owner FROM turn_queue WHERE turn_id=?').get(turnId)?.owner,null)
    assert.equal(reopened.prepare('SELECT status FROM questions WHERE id=?').get(question.questionId)?.status,'open')
    assert.equal(reopened.prepare('SELECT status FROM actions WHERE id=?').get(pending.id)?.status,'pending')
  } finally {reopened.close()}
})

import {ChatWorker} from '../src/conversations/worker.js'
await test('15.E01 another consumer cannot recover a live lease or exceed two active conversations',async t=>{
  const s=setup(t),{db,w,turnId}=s
  const make=(name:string)=>{
    const result=writeConversation(db,w,{version:1,command:'conversation.create',requestId:name,title:name})
    assert.ok(result.kind==='created')
    const {id,branchId}=result.conversation
    const first=writeConversation(db,w,{version:1,command:'turn.submit',conversationId:id,branchId,revision:0,
      expectedHead:null,requestId:name+'-1',intent:'chat',parts:[{kind:'text',text:name}]})
    assert.ok(first.kind==='accepted')
    return first.accepted.turnId
  }
  const second=make('second'),third=make('third')
  const active=startAnswer(db,turnId)
  const other=openDatabase(w)
  try {
    const worker=new ChatWorker(other)
    assert.throws(()=>startAnswer(other,turnId),/TURN_NOT_QUEUED/)
    startAnswer(other,second)
    assert.throws(()=>startAnswer(db,third),/TURN_BUSY/)
    await worker.close()
    assert.equal(db.prepare("SELECT count(*) n FROM turns WHERE status='running'").get()?.n,2)
    finishAnswer(db,active,{status:'cancelled',outcome:'CANCELLED',text:''})
    assert.equal(startAnswer(other,third).turnId,third)
  } finally {other.close()}
})

await test('15.E02/E03 withdrawing the middle repairs lineage, archive restore requires confirmation',t=>{
  const s=setup(t),{db,c,w,turnId}=s
  const middle=enqueue(s,'middle'),last=enqueue(s,'last')
  const change=(id:string,op:'withdraw'|'up'|'confirm')=>changeQueue(db,w,{version:1,command:'queue.change',
    turnId:id,conversationId:c.id,revision:getConversation(db,w,c.id).revision,op})
  change(middle,'withdraw')
  change(last,'up')
  db.prepare('UPDATE conversations SET archived_at=1 WHERE id=?').run(c.id)
  assert.throws(()=>change(last,'confirm'),/HEAD_CHANGED/)
  db.prepare('UPDATE conversations SET archived_at=NULL WHERE id=?').run(c.id)
  assert.throws(()=>startAnswer(db,last),/QUEUE_BLOCKED/)
  change(last,'confirm')
  const first=startAnswer(db,last)
  finishAnswer(db,first,completionPolicy({stopReason:'stop',content:[{type:'text',text:'completed'}]}))
  change(turnId,'confirm')
  const history=JSON.stringify(chatHistory(db,w,startAnswer(db,turnId),config))
  assert.match(history,/completed/)
  assert.doesNotMatch(history,/middle/)
})

await test('15.F01 snapshot follows only head ancestors and rejects cyclic parents',t=>{
  const s=setup(t),{db,c,w,messageId}=s
  const later=enqueue(s,'later')
  const last=getConversation(db,w,c.id).headMessageId
  assert.ok(last)
  const reparent=db.prepare('UPDATE messages SET parent_id=? WHERE id=?')
  assert.throws(()=>db.prepare('UPDATE messages SET seq=1000 WHERE id=?').run(messageId),/INVALID_PARENT/)
  assert.throws(()=>reparent.run(last,messageId),/INVALID_PARENT/)
  assert.throws(()=>reparent.run(last,last),/INVALID_PARENT/)
  reparent.run(null,last)
  assert.deepEqual(readSnapshot(db,w,c.id,null,10).turns.map(turn=>turn.id),[later])
})

function branch(s:ReturnType<typeof setup>,op:'fork'|'switch',target:string) {
  const {db,w,c}=s
  const {branchId,revision}=getConversation(db,w,c.id)
  return writeConversation(db,w,{command:'branch.change',version:1,requestId:op+target+String(revision),conversationId:c.id,branchId,revision,op,target})
}
await test('15.F02 historical branch preserves original suffix and is free to browse',t=>{
  const s=setup(t),{db,w,c,turnId,messageId}=s
  const a=startAnswer(db,turnId)
  finishAnswer(db,a,completionPolicy({stopReason:'stop',content:[{type:'text',text:'original'}]}))
  const before=readSnapshot(db,w,c.id,null,20)
  branch(s,'fork',messageId)
  assert.equal(readSnapshot(db,w,c.id,null,20).messages.length,1)
  assert.throws(()=>branch(s,'fork',a.messageId),/HEAD_CHANGED/)
  branch(s,'switch',c.branchId)
  assert.deepEqual(readSnapshot(db,w,c.id,null,20).messages,before.messages)
  assert.equal(db.prepare('SELECT count(*) n FROM model_calls').get()?.n,0)
})

function revise(s:ReturnType<typeof setup>,op:import('../../contracts/conversation.js').HistoryAction['op'],messageId:string,text:string) {
  const {db,w,c}=s
  const h=getConversation(db,w,c.id)
  const input:Submit={version:1,command:'turn.submit',requestId:'revise-'+text,conversationId:c.id,branchId:h.branchId,
    expectedHead:h.headMessageId,revision:h.revision,intent:'chat',history:{op,messageId},parts:[{kind:'text',text}]}
  const result=writeConversation(db,w,input)
  assert.ok(result.kind==='accepted')
  assert.deepEqual(writeConversation(db,w,input),result)
  return result.accepted
}
function complete(db:ReturnType<typeof setup>['db'],id:string,text:string) {
  const turn=startAnswer(db,id)
  finishAnswer(db,turn,completionPolicy({stopReason:'stop',content:[{type:'text',text}]}))
  return turn
}
await test('15.F03 edit B creates a sibling with provenance and excludes C from the new model context',t=>{
  const s=setup(t),{db,w,c,turnId}=s
  complete(db,turnId,'A')
  const b=complete(db,enqueue(s,'old-B'),'answer-B')
  complete(db,enqueue(s,'old-C'),'answer-C')
  const old=readSnapshot(db,w,c.id,null,20)
  const origin=old.messages.find(m=>m.role==='user'&&m.turnId===b.turnId)
  assert.ok(origin)
  const next=revise(s,'edit',origin.id,'new-B')
  const page=readSnapshot(db,w,c.id,null,20)
  assert.equal(page.messages.at(-1)?.originId,origin.id)
  assert.equal(page.messages.length,3)
  const history=JSON.stringify(chatHistory(db,w,startAnswer(db,next.turnId),config))
  assert.match(history,/new-B/)
  assert.doesNotMatch(history,/old-B|old-C|answer-C/)
  branch(s,'switch',c.branchId)
  assert.deepEqual(readSnapshot(db,w,c.id,null,20).messages,old.messages)
})

await test('15.F04 candidates share an actual question, not previous answers or tools',t=>{
  const s=setup(t),{db,w,c,turnId,messageId}=s
  const original=complete(db,turnId,'previous')
  const next=revise(s,'regenerate',original.messageId,'regenerate')
  const candidate=startAnswer(db,next.turnId)
  assert.equal(candidate.messageId,next.messageId)
  const history=chatHistory(db,w,candidate,config)
  assert.equal(history.length,1)
  assert.equal(history[0]?.content,'第一条')
  const call=beginCall(db,next.turnId,config)
  bindCall(db,candidate,call)
  endCall(db,call,{stopReason:'stop',usage:{input:4,output:2,cacheRead:0,cacheWrite:0,totalTokens:6,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}})
  finishAnswer(db,candidate,completionPolicy({stopReason:'stop',content:[{type:'text',text:'second'}]}))
  const result=readSnapshot(db,w,c.id,null,10)
  assert.equal(result.messages.length,2)
  assert.equal(result.messages[1]?.parentId,messageId)
  assert.deepEqual(result.messages[1]?.candidates?.map(a=>a.tokens),[null,6])
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
})

await test('15.F05 explicit retry needs failure, continuation includes the partial in a fresh call',t=>{
  const s=setup(t),{db,w,turnId}=s
  const first=startAnswer(db,turnId)
  const call=beginCall(db,turnId,config)
  bindCall(db,first,call)
  appendDelta(db,first,call,0,'partial draft')
  endCall(db,call)
  finishAnswer(db,first,{status:'failed',outcome:'MODEL_ERROR',text:''})
  const retry=revise(s,'retry',first.messageId,'retry')
  const second=startAnswer(db,retry.turnId)
  assert.equal(chatHistory(db,w,second,config).length,1)
  const secondCall=beginCall(db,retry.turnId,config)
  bindCall(db,second,secondCall)
  appendDelta(db,second,secondCall,0,'accepted fragment')
  endCall(db,secondCall)
  finishAnswer(db,second,{status:'cancelled',outcome:'CANCELLED',text:''})
  assert.throws(()=>revise(s,'retry',second.messageId,'bad'),/HEAD_CHANGED/)
  const continuation=revise(s,'continue',second.messageId,'continue')
  const context=chatHistory(db,w,startAnswer(db,continuation.turnId),config)
  assert.deepEqual(context.map(m=>m.role),['user','assistant','user'])
  assert.match(JSON.stringify(context),/accepted fragment/)
  assert.doesNotMatch(JSON.stringify(context),/partial draft/)
  assert.equal(db.prepare('SELECT count(*) n FROM model_calls').get()?.n,2)
})

import {assertBranchCommand} from '../src/conversations/branches.js'
await test('15.F06 branch owns neither the old queue nor approvals or question consumption',t=>{
  const s=setup(t),{db,w,c,turnId}=s
  const a=complete(db,turnId,'first')
  const queued=enqueue(s,'queued')
  const task=createTask(db,w,'linked','file')
  db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(w,c.id,turnId,task.taskId)
  const run=startRun(db,w,task.taskId,'test')
  const pending=proposeAction(db,w,run.runId,'pending.txt',Buffer.from('new'),'owner',new Date(Date.now()+60000).toISOString())
  const question=createTask(db,w,'clarify','question')
  db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(w,c.id,turnId,question.taskId)
  const q=waitForQuestion(db,w,startRun(db,w,question.taskId,'ask').runId,'title?')
  const action={actionId:pending.id,branchId:c.branchId}
  assertBranchCommand(db,w,action)
  branch(s,'fork',a.messageId)
  const h=getConversation(db,w,c.id)
  assert.throws(()=>assertBranchCommand(db,w,action),/HEAD_CHANGED/)
  assert.throws(()=>assertBranchCommand(db,w,{...action,branchId:h.branchId}),/HEAD_CHANGED/)
  assert.deepEqual(workItems(db,w,c.id),[])
  assert.throws(()=>writeConversation(db,w,{version:1,command:'turn.submit',requestId:'stale',conversationId:c.id,
    branchId:h.branchId,revision:h.revision,expectedHead:h.headMessageId,intent:'execute',taskQuestion:q.questionId,
    parts:[{kind:'text',text:'bad'}]}),/QUESTION_NOT_OPEN/)
  assert.throws(()=>startAnswer(db,queued),/QUEUE_BLOCKED/)
  complete(db,enqueue({...s,c:h},'other branch'),'independent')
  branch(s,'switch',c.branchId)
  assert.throws(()=>startAnswer(db,queued),/QUEUE_BLOCKED/)
  assert.equal(workItems(db,w,c.id).length,2)
  assert.equal(db.prepare('SELECT attempt_count FROM actions').get()?.attempt_count,0)
})

await test('15.F07 shared file changes are visible across branches without restoring disk',t=>{
  const s=setup(t),{c,db,w,turnId}=s
  const a=complete(db,turnId,'before')
  const {taskId}=createTask(db,w,'deliver','write')
  db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(w,c.id,turnId,taskId)
  const write=(text:string)=>{
    const run=startRun(db,w,taskId,'test')
    const action=proposeAction(db,w,run.runId,'shared.txt',Buffer.from(text),'owner',new Date(Date.now()+60000).toISOString())
    approveAction(db,w,action.id,'owner')
  }
  write('V1')
  branch(s,'fork',a.messageId)
  const b=getConversation(db,w,c.id)
  branch(s,'switch',c.branchId)
  write('V2')
  branch(s,'switch',b.branchId)
  const entry=readSnapshot(db,w,c.id,null,20).deliveries?.[0]
  assert.equal(entry?.previous,1)
  assert.equal(entry?.version,2)
  assert.notEqual(entry?.original,entry?.digest)
  assert.equal(readFileSync(join(w,'shared.txt'),'utf8'),'V2')
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,2)
})

await test('15.F04 project variants inherit only original input paths and cannot escalate intent',t=>{
  const s=setup(t),{db,c,w,turnId}=s
  complete(db,turnId,'ok')
  const h=getConversation(db,w,c.id)
  const input:Submit={version:1,command:'turn.submit',conversationId:c.id,branchId:h.branchId,revision:h.revision,
    expectedHead:h.headMessageId,requestId:'analysis',intent:'analyze',sources:['report.md'],parts:[{kind:'text',text:'analyze'}]}
  const q=writeConversation(db,w,input)
  assert.ok(q.kind==='accepted')
  const old=complete(db,q.accepted.turnId,'result')
  const latest=getConversation(db,w,c.id)
  const replay:Submit={...input,revision:latest.revision,expectedHead:latest.headMessageId,requestId:'candidate',
    history:{op:'regenerate',messageId:old.messageId}}
  assert.throws(()=>writeConversation(db,w,{...replay,sources:['other.md']}),/HEAD_CHANGED/)
  delete replay.sources
  assert.throws(()=>writeConversation(db,w,{...replay,intent:'execute'}),/HEAD_CHANGED/)
  const candidate=writeConversation(db,w,replay)
  assert.ok(candidate.kind==='accepted')
  assert.equal(db.prepare('SELECT path FROM turn_inputs WHERE turn_id=?').get(candidate.accepted.turnId)?.path,'report.md')
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get()?.n,0)
})

await test('16.01 legacy calls retain totals with unknown cache usage after upgrade',t=>{
  const {db,w,turnId}=setup(t)
  const call=beginCall(db,turnId,config)
  db.exec(`ALTER TABLE model_calls DROP COLUMN cache_read_tokens;
    ALTER TABLE model_calls DROP COLUMN cache_write_tokens;
    DELETE FROM schema_migrations WHERE version=60;`)
  db.prepare('UPDATE model_calls SET input_tokens=17,output_tokens=2 WHERE id=?').run(call)
  const upgraded=openDatabase(w)
  try {
    const row=upgraded.prepare('SELECT * FROM model_calls WHERE id=?').get(call)
    assert.deepEqual([row?.input_tokens,row?.output_tokens,row?.cache_read_tokens,row?.cache_write_tokens],[17,2,null,null])
  } finally { upgraded.close() }
})

import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
await test('16.09 cache report isolates workspaces and excludes unknown or active calls from the ratio',t=>{
  const {db,w,turnId}=setup(t)
  const cli=fileURLToPath(new URL('../src/release-cli.js',import.meta.url))
  const report=(workspace:string)=>execFileSync(process.execPath,[cli,'cache-report',w,workspace],{encoding:'utf8'}).trim()
  endCall(db,beginCall(db,turnId,config,5))
  const usage={input:2,cacheRead:6,cacheWrite:2,output:1,totalTokens:11,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
  endCall(db,beginCall(db,turnId,config,5),{stopReason:'stop',usage})
  endCall(db,beginCall(db,turnId,config,5),{stopReason:'stop',usage:{...usage,input:20,cacheRead:0,cacheWrite:0,totalTokens:21}})
  endCall(db,beginCall(db,turnId,{...config,model:'unknown'},5))
  beginCall(db,turnId,config,5)
  assert.equal(report(join(w,'other')),'[]')
  assert.deepEqual(JSON.parse(report(w)),[
    {provider:config.provider,model:config.model,intent:'chat',calls:3,measured:2,inputTokens:30,cacheReadTokens:6,cacheWriteTokens:2,readShare:0.2},
    {provider:config.provider,model:'unknown',intent:'chat',calls:1,measured:0,inputTokens:null,cacheReadTokens:null,cacheWriteTokens:null,readShare:null}
  ])
})

await test('16.11 context report counts cached input once, preserves unknowns and checks reserved output',t=>{
  const {db,w,turnId}=setup(t)
  const cli=fileURLToPath(new URL('../src/release-cli.js',import.meta.url))
  const report=(workspace:string)=>execFileSync(process.execPath,[cli,'context-report',w,workspace],{encoding:'utf8'}).trim()
  const budget={window:100,reserve:10}
  for (const input of [39,40,70]) {
    endCall(db,beginCall(db,turnId,config,5,budget),{stopReason:'stop',usage:{
      input,cacheRead:18,cacheWrite:2,output:1,totalTokens:input+21,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}
    }})
  }
  endCall(db,beginCall(db,turnId,config,5))
  beginCall(db,turnId,config,5,budget)
  assert.equal(report(join(w,'other')),'[]')
  const group={provider:config.provider,model:config.model,intent:'chat'}
  assert.deepEqual(JSON.parse(report(w)),[
    {...group,windowTokens:null,outputReserve:null,calls:1,measured:0,peakInputShare:null,minHeadroomTokens:null,softLimitCalls:null,reserveExhaustedCalls:null},
    {...group,windowTokens:100,outputReserve:10,calls:3,measured:3,peakInputShare:0.9,minHeadroomTokens:0,softLimitCalls:2,reserveExhaustedCalls:1}
  ])
})
