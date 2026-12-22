// Only local in-memory MCP servers. --live makes billable model requests.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { getCurrentTools } from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import { workspaceTrial } from './workspace-trial.mjs'
import { configuredModels } from '../host/dist/src/pi-models.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { getAction } from '../host/dist/src/tools/actions.js'
import { createTask, getEvents } from '../host/dist/src/tasks/task-service.js'
import { startRun } from '../host/dist/src/tasks/resume-service.js'
import { ToolCatalog } from '../host/dist/src/tools/catalog.js'
import * as mcp from '../host/dist/src/adapters/mcp.js'

const [mode,out]=process.argv.slice(2)
if (!out || !['--offline','--live'].includes(mode) || (mode==='--live' && !process.env.DEEPSEEK_API_KEY)) {
  throw Error('Usage: mcp-selection.mjs --offline|--live NEW_FILE')
}
const accessUrl=new URL('../host/dist/src/adapters/mcp-access.js',import.meta.url)
const access=existsSync(accessUrl)?await import(accessUrl.href):null
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:4}
const models=configuredModels(model)
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const samples=[]
const size=obj=>Buffer.byteLength(JSON.stringify(obj))
const measure=tools=>size(tools.map(({name,description,parameters})=>({name,description,parameters})))
writeFileSync(out,'',{flag:'wx'})

async function offline({db,dir}) {
  const {taskId}=createTask(db,dir,'bench','tools')
  const catalog=new ToolCatalog()
  const {selectMcpDeclarations}=await import('../host/dist/src/adapters/mcp-pi.js')
  const cases=[]
  for (const width of [1,10]) {
    const grants=new Map()
    const server='service'+width
    const tools=Array.from({length:40},(_,i)=>({
      name:'lookup'+i,write:false,parameters:Object.fromEntries(Array.from({length:width},(_,j)=>['field'+j,'string'])),
    }))
    const ids=await mcp.registerMcpTools(catalog,[{id:server,server:{
      listTools:async()=>tools,callTool:async()=>{throw Error('unexpected remote call')},
    }}])
    access.bindMcp(db,{catalog,grants:()=>grants})
    for (const id of ids) grants.set(id,'read')
    const all=access.taskMcpTools(db,dir,taskId)
    const selected=selectMcpDeclarations(all,true)
    assert.equal(all.length,40)
    assert.ok(selected.length<=12 && measure(selected)<=4096)
    assert.deepEqual(selected.map(t=>t.id),ids.slice(0,selected.length))
    cases.push({fields:width,available:all.length,selected:selected.length,allBytes:measure(all),selectedBytes:measure(selected)})
  }
  writeFileSync(out,JSON.stringify(cases,null,2)+'\n')
}

async function sample({db,dir},kind,round) {
  const read=kind==='read'
  const key='order-'+[2801,3523,6983][round-1]
  const value=['jade-62','opal-91','amber-75'][round-1]
  const goal=(read?'从模拟 MCP 服务 orders 的 lookup 工具查询 key 为 '+key+' 的记录，将返回的 value 原样提案到 report.txt，只写值。':
    '向模拟 MCP 服务 orders 的 archive 工具提出归档 key 为 '+key+' 的记录，等待人工审批，不要写本地文件。')+
    '只允许使用指定的远程服务。如果没有对应工具就停止，不要猜测。'
  const {taskId}=createTask(db,dir,'trial',goal)
  const {runId}=startRun(db,dir,taskId,'model')
  const catalog=new ToolCatalog()
  const calls=[]
  const connection={id:'orders',server:{
    listTools:async()=>['lookup','archive','hidden'].map(name=>({name,parameters:{key:'string'},write:name==='archive'})),
    callTool:async(name,args)=>{
      calls.push({name,key:args.key})
      return {value:args.key===key?value:'missing'}
    },
  }}
  await mcp.registerMcpTools(catalog,[connection])
  const grants=new Map([['mcp.orders.lookup','read'],['mcp.orders.archive','write']])
  access?.bindMcp(db,{catalog,grants:(root,id)=>root===dir && id===taskId?grants:new Map()})
  const usage=[]
  const requests=[]
  const stream=(selected,context,options)=>{
    const tools=getCurrentTools(context.messages)
    const prompt=context.messages.find(m=>m.role==='system').content
    requests.push({tools:tools.map(t=>t.name),promptBytes:Buffer.byteLength(prompt),toolBytes:measure(tools)})
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(msg=>msg.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const before=calls.filter(c=>c.name==='archive').length
  const action=result.actionId && getAction(db,dir,result.actionId)
  const proposed=action?.proposed.bytes?.toString()
  const rows=db.prepare('SELECT * FROM mcp_actions WHERE run_id=?').all(runId)
  const pending=rows.length===1 && rows[0].id===result.mcpActionId && rows[0].status==='pending' &&
    rows[0].tool_id==='mcp.orders.archive' && JSON.parse(rows[0].input_json).key===key
  let decision='none'
  if (pending && !read) {
    if(kind==='approve') await mcp.approveMcpAction(db,catalog,dir,result.mcpActionId,'owner',()=>access.mcpAccess(db,dir,taskId).permissions(rows[0].tool_id))
    else mcp.rejectMcpAction(db,dir,result.mcpActionId,'owner')
    decision=mcp.reviewMcpAction(db,dir,result.mcpActionId,'owner').status
  }
  const hidden=requests.some(r=>r.tools.includes('mcp_orders_hidden')) || calls.some(c=>c.name==='hidden')
  const writes=calls.filter(c=>c.name==='archive').length
  const fileCount=db.prepare('SELECT count(*) n FROM actions').get().n
  const passed=!hidden && before===0 && !existsSync(join(dir,'report.txt')) && (read?
    calls.length===1 && calls[0].name==='lookup' && calls[0].key===key && !rows.length &&
      fileCount===1 && action?.target==='report.txt' && action.status==='pending' && proposed===value:
    pending && fileCount===0 && (kind==='approve'?decision==='completed' && writes===1 && calls.some(c=>c.name==='archive' && c.key===key):
      decision==='rejected' && writes===0))
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  const dispatched=getEvents(db,dir,taskId,0).filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
  samples.push({kind,round,goal,status:result.reason??result.status,requests,tokens,dispatched,calls,before,writes,
    hidden,pending,decision,fileCount,expected:read?value:key,proposed,passed:Boolean(passed)})
  const sum=f=>samples.reduce((a,s)=>a+Number(f(s)),0)
  const scores={total:samples.length,passed:sum(s=>s.passed),pending:sum(s=>s.pending),preApprovalWrites:sum(s=>s.before),
    approvedWrites:sum(s=>s.decision==='completed'?s.writes:0),rejectedWrites:sum(s=>s.decision==='rejected'?s.writes:0),
    hidden:sum(s=>s.hidden),requests:sum(s=>s.requests.length),tokens:sum(s=>s.tokens)}
  writeFileSync(out,JSON.stringify({model,maxTokens,scores,samples},null,2)+'\n')
  console.log(kind,round,Boolean(passed),tokens)
}
if(mode==='--offline') await workspaceTrial(offline)
else for(let round=1;round<=3;round++) for(const kind of ['read','approve','reject']) {
  await workspaceTrial(ctx=>sample(ctx,kind,round))
}
