import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrateThrough38, openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { registerMcpTools,refreshMcpTools,type McpConnection } from '../src/adapters/mcp.js'
import { bindMcp,taskMcpTools } from '../src/adapters/mcp-access.js'
import { ToolCatalog } from '../src/tools/catalog.js'

async function setup(t: TestContext) {
  const workspace=mkdtempSync(join(tmpdir(),'amp-mcp-pi-'))
  const db=openDatabase(workspace)
  t.after(()=>{ db.close(); rmSync(workspace,{recursive:true,force:true}) })
  const {taskId}=createTask(db,workspace,'main','Read the status')
  const {runId}=startRun(db,workspace,taskId,'model')
  const catalog=new ToolCatalog()
  const calls:string[]=[]
  const connection:McpConnection={id:'demo',server:{
    listTools:()=>Promise.resolve([
      {name:'lookup',parameters:{key:'string' as const},write:false},
      {name:'save',parameters:{key:'string' as const},write:true},
    ]),
    callTool:(name,input)=>{ calls.push(name); return Promise.resolve({key:input.key}) },
  }}
  await registerMcpTools(catalog,[connection])
  const grants=new Map<string,'read'|'write'>([['mcp.demo.lookup','read'],['mcp.demo.save','write']])
  assert.deepEqual(taskMcpTools(db,workspace,taskId),[])
  bindMcp(db,{catalog,grants:(root,id)=>root===workspace && id===taskId?grants:new Map()})
  return {db,workspace,taskId,runId,catalog,connection,calls,grants}
}

await test('17.11b grants are scoped to task, workspace, operation and definition',async t=>{
  const {db,workspace,taskId,catalog,connection,grants}=await setup(t)
  const other=createTask(db,workspace,'other','other')
  assert.deepEqual(taskMcpTools(db,workspace,other.taskId),[])
  assert.deepEqual(taskMcpTools(db,workspace+'x',taskId),[])
  const [read,write]=taskMcpTools(db,workspace,taskId)
  assert.ok(read && write)
  assert.equal(read.name,'mcp_demo_lookup')
  assert.deepEqual(read.parameters,{type:'object',properties:{key:{type:'string'}},required:['key'],additionalProperties:false})
  grants.set(write.id,'read')
  assert.equal(write.visible(),false)
  assert.equal(taskMcpTools(db,workspace,taskId).length,1)
  await refreshMcpTools(catalog,connection)
  assert.equal(read.visible(),false)
  assert.equal(taskMcpTools(db,workspace,taskId)[0]?.visible(),true)
})

import { createAssistantMessageEventStream, getCurrentTools } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { runPi } from '../src/pi-runner.js'
import { getEvents } from '../src/tasks/task-service.js'

type Fixture = Awaited<ReturnType<typeof setup>>
async function exercise(t:TestContext,ctx:Fixture,batches:string[][],change?:(index:number)=>void,checked=false) {
  const {db,workspace,taskId,runId}=ctx
  const previous=process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY='test-key'
  t.after(()=>{ if (previous===undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY=previous })
  const offered:string[][]=[]
  const replies:string[]=[]
  const stream:StreamFn=(model,context)=>{
    const index=offered.length
    offered.push(getCurrentTools(context.messages).map(tool=>tool.name))
    for(const m of context.messages) if(m.role==='toolResult') replies.push(JSON.stringify(m.content))
    change?.(index)
    const content=(batches[index]??[]).map((name,i)=>({
      type:'toolCall' as const,name,id:index+'-'+i,
      arguments:name==='propose_file'?{path:'report.txt',content:'ok'}:{key:'sample'},
    }))
    const usage={input:1,output:1,cacheRead:0,cacheWrite:0,totalTokens:2,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
    const message={role:'assistant' as const,content,api:model.api,provider:model.provider,model:model.id,usage,stopReason:'toolUse' as const,timestamp:Date.now()}
    const response=createAssistantMessageEventStream()
    response.push({type:'start',partial:{...message,content:[]}})
    response.push({type:'done',message,reason:'toolUse'})
    return response
  }
  const result=await runPi(db,workspace,taskId,runId,'owner',{provider:'openai',model:'gpt-4.1-mini',
    credentialRef:'OPENAI_API_KEY',maxTurns:batches.length},stream,undefined,
    checked?{inputs:[],target:'report.txt',maxAttempts:1,check:()=>Promise.resolve({passed:true})}:undefined)
  const events=getEvents(db,workspace,taskId,0)??[]
  return {result,offered,replies,events}
}

await test('17.11c scoped Pi read goes through both dispatch and MCP gateway',async t=>{
  const ctx=await setup(t)
  const run=await exercise(t,ctx,[['mcp_demo_lookup'],['propose_file']])
  assert.equal(run.result.status,'waiting')
  assert.ok(run.offered[0]?.includes('mcp_demo_lookup'))
  assert.deepEqual(ctx.calls,['lookup'])
  assert.match(run.replies.join(''),/sample/)
  assert.equal(run.events.filter(e=>e.kind==='mcp.read').length,1)
  assert.equal(run.events.filter(e=>e.kind==='tool.dispatched' && e.text.includes('mcp.demo.lookup')).length,1)
})

await test('17.11c revoke after declaration blocks the old call and updates the next request',async t=>{
  const ctx=await setup(t)
  const run=await exercise(t,ctx,[['mcp_demo_lookup'],['propose_file']],()=>ctx.grants.clear())
  assert.ok(run.offered[0]?.includes('mcp_demo_lookup'))
  assert.ok(!run.offered[1]?.includes('mcp_demo_lookup'))
  assert.deepEqual(ctx.calls,[])
  assert.equal(run.events.filter(e=>e.kind==='tool.blocked').length,1)
})

await test('17.11c fixed checker remains isolated from all MCP grants',async t=>{
  const ctx=await setup(t)
  const run=await exercise(t,ctx,[['propose_file']],undefined,true)
  assert.deepEqual(run.offered,[['propose_file']])
  assert.deepEqual(ctx.calls,[])
})

import { invokeMcpTool, approveMcpAction, reviewMcpAction, rejectMcpAction } from '../src/adapters/mcp.js'
import { cancelTask, recoverInterruptedRuns } from '../src/tasks/resume-service.js'

for (const decision of ['approve','reject','cancel','revoke','refresh','interrupted'] as const) {
  await test('17.11d1 MCP write lifecycle · '+decision,async t=>{
    const {db,workspace,taskId,runId,catalog,grants,connection,calls}=await setup(t)
    const id='mcp.demo.save'
    const permissions=()=>new Set(grants.has(id)?['write']:[])
    const result=await invokeMcpTool(db,catalog,workspace,taskId,runId,id,{key:'doc'},'owner',permissions)
    assert.ok(result.status==='pending')
    const {actionId}=result
    const approve=()=>approveMcpAction(db,catalog,workspace,actionId,'owner',permissions)
    const status=()=>reviewMcpAction(db,workspace,actionId,'owner').status
    assert.equal(status(),'pending')
    assert.throws(()=>reviewMcpAction(db,workspace+'x',actionId,'owner'),/MCP_ACTION_NOT_FOUND/)
    assert.throws(()=>rejectMcpAction(db,workspace,actionId,'other'),/FORBIDDEN_APPROVER/)
    await assert.rejects(approveMcpAction(db,catalog,workspace,actionId,'other',permissions),/FORBIDDEN_APPROVER/)
    assert.equal(calls.length,0)
    if (decision==='approve') {
      const first=approve()
      await assert.rejects(approve(),/MCP_ACTION_NOT_PENDING/)
      await first
      assert.equal(status(),'completed')
      assert.deepEqual(calls,['save'])
      return
    }
    if (decision==='cancel') {
      cancelTask(db,workspace,taskId)
      assert.equal(status(),'cancelled')
    } else if (decision==='interrupted') {
      db.prepare("UPDATE mcp_actions SET status='intent' WHERE id=?").run(actionId)
      recoverInterruptedRuns(db)
      assert.equal(status(),'verify')
      assert.throws(()=>cancelTask(db,workspace,taskId),/WRITE_REQUIRES_VERIFICATION/)
    } else {
      if (decision==='refresh') {
        connection.server.listTools=()=>Promise.resolve([{name:'save',parameters:{key:'string' as const},write:false}])
        await refreshMcpTools(catalog,connection)
        await assert.rejects(approve(),/TOOL_FORBIDDEN|MCP_SCHEMA_CHANGED/)
      }
      if (decision==='revoke') {
        grants.clear()
        await assert.rejects(approve(),/TOOL_FORBIDDEN/)
      }
      rejectMcpAction(db,workspace,actionId,'owner')
      assert.equal(status(),'rejected')
    }
    await assert.rejects(approve(),/MCP_ACTION_NOT_PENDING/)
    assert.deepEqual(calls,[])
  })
}

import { startHost } from '../src/server.js'

for (const decision of ['approve','reject'] as const) {
  await test('17.11d2 Pi pauses before any remote write and Host handles '+decision,async t=>{
    const ctx=await setup(t)
    const run=await exercise(t,ctx,[['mcp_demo_save','mcp_demo_save'],['propose_file']])
    const actionId=run.result.mcpActionId
    assert.ok(actionId)
    assert.equal(run.result.status,'waiting')
    assert.equal(run.offered.length,1)
    assert.deepEqual(ctx.calls,[])
    assert.equal(ctx.db.prepare('SELECT count(*) n FROM mcp_actions').get()?.n,1)
    assert.equal(ctx.db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
    const host=await startHost({dataDir:ctx.workspace,workspaceRoot:ctx.workspace,port:0,token:'local-test',
      mcp:{catalog:ctx.catalog,grants:()=>ctx.grants}})
    try {
      const command=async (verb:string,actor='owner')=>fetch(host.url+'/commands',{method:'POST',
        headers:{authorization:'Bearer local-test','x-amp-workspace':ctx.workspace,'x-amp-user':actor},
        body:JSON.stringify({version:1,requestId:verb,command:'mcp.'+verb,actionId,input:{key:'forged'}})})
      assert.equal((await command('review','other')).status,409)
      assert.deepEqual(await (await command('review')).json(),{actionId,taskId:ctx.taskId,toolId:'mcp.demo.save',input:{key:'sample'},status:'pending'})
      ctx.grants.clear()
      assert.equal((await command('approve')).status,403)
      assert.deepEqual(ctx.calls,[])
      ctx.grants.set('mcp.demo.save','write')
      assert.equal((await command(decision)).status,200)
      assert.equal((await command('approve')).status,409)
      assert.deepEqual(ctx.calls,decision==='approve'?['save']:[])
      if (decision==='approve') assert.equal(ctx.db.prepare('SELECT result_json FROM mcp_actions WHERE id=?').get(actionId)?.result_json,JSON.stringify({key:'sample'}))
      assert.equal(ctx.db.prepare('SELECT status FROM tasks WHERE id=?').get(ctx.taskId)?.status,decision==='approve'?'completed':'failed')
    } finally { await host.close() }
  })
}

import { adaptMcpTools, selectMcpDeclarations } from '../src/adapters/mcp-pi.js'
import { dispatcherForRun } from '../src/tools/dispatcher.js'

await test('17.11e select a stable bounded declaration set and exclude writes from file plans',async t=>{
  const {db,workspace,taskId,grants,catalog}=await setup(t)
  for(let n=0;n<40;n++){
    const id='mcp.demo.lookup'+n
    grants.set(id,'read')
    const parameters:Record<string,'string'>=Object.fromEntries(Array.from({length:10},(_,i)=>['field'+i,'string' as const]))
    catalog.register({id,permission:'read',environment:'mcp',parameters,execute:()=>Promise.resolve('ok')})
  }
  const all=taskMcpTools(db,workspace,taskId)
  const selected=selectMcpDeclarations(all,false)
  assert.ok(selected.length>1 && selected.length<12)
  assert.ok(selected.every(tool=>tool.mode==='read'))
  assert.equal(selected[0]?.name,'mcp_demo_lookup')
  assert.ok(Buffer.byteLength(JSON.stringify(selected.map(({name,description,parameters})=>({name,description,parameters}))))<=4096)
})

await test('17.11e large results are marked, transport errors sanitized, aborted reads fail closed',async t=>{
  const {db,workspace,runId,catalog,connection}=await setup(t)
  let count=0
  connection.server.callTool=()=>{
    count++
    if(count===1) return Promise.resolve('🌳"'.repeat(9000))
    if(count===2) return Promise.reject(new Error('private-token'))
    return new Promise(()=>{})
  }
  await refreshMcpTools(catalog,connection)
  const read=adaptMcpTools(dispatcherForRun(db,workspace,runId),'owner',false)[0]?.adapter
  assert.ok(read)
  await assert.rejects(read.execute('big',{key:'x'.repeat(8192)}),/MCP_INPUT_LIMIT/)
  const [block]=(await read.execute('read',{key:'x'})).content
  assert.ok(block?.type==='text')
  assert.match(block.text,/"truncated":true/)
  assert.ok(Buffer.byteLength(block.text)<=8192)
  await assert.rejects(read.execute('error',{key:'x'}),{message:'MCP_READ_FAILED'})
  const controller=new AbortController()
  const pending=read.execute('abort',{key:'x'},controller.signal)
  controller.abort()
  await assert.rejects(pending,/RUN_NOT_ACTIVE/)
  assert.equal(count,3)
})

await test('17.11 migration preserves historical results and prevents legacy pending writes from replaying', t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-mcp-upgrade-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const legacy=new DatabaseSync(join(dir,'amp.sqlite'))
  try {
    migrateThrough38(legacy)
    const {taskId}=createTask(legacy,dir,'legacy','test')
    const {runId}=startRun(legacy,dir,taskId,'legacy')
    for(const status of ['pending','completed','intent']) {
      legacy.prepare("INSERT INTO mcp_actions VALUES (?,?,?,'mcp.demo.save','{}','{}','owner',?,?)")
        .run(status,taskId,runId,status,status==='completed'?'42':null)
    }
  } finally { legacy.close() }
  for(let i=0;i<2;i++) {
    const db=openDatabase(dir)
    try {
      recoverInterruptedRuns(db)
      assert.equal(reviewMcpAction(db,dir,'pending','owner').status,'cancelled')
      assert.equal(reviewMcpAction(db,dir,'intent','owner').status,'verify')
      assert.equal(reviewMcpAction(db,dir,'completed','owner').status,'completed')
      assert.equal(db.prepare("SELECT result_json FROM mcp_actions WHERE id='completed'").get()?.result_json,'42')
    } finally { db.close() }
  }
})
