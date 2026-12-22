// Synthetic workspace only. --live makes billable requests.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCurrentTools } from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import { workspaceTrial } from './workspace-trial.mjs'
import { configuredModels } from '../host/dist/src/pi-models.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { piReadTool } from '../host/dist/src/pi-tools.js'
import { proposalCheck } from '../host/dist/src/tasks/proposal-check.js'
import { getAction } from '../host/dist/src/tools/actions.js'
import { getEvents } from '../host/dist/src/tasks/task-service.js'

const [mode,out] = process.argv.slice(2)
if (!out || !['--live','--offline'].includes(mode) || (mode==='--live' && !process.env.DEEPSEEK_API_KEY)) {
  throw Error('Usage: read-ranges.mjs --offline|--live NEW_FILE')
}
writeFileSync(out,'',{flag:'wx'})
const model = {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6}
const models = configuredModels(model)
const maxTokens = 512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const target = 'report.txt'
const path = 'src/entries.txt'
const samples = []
const bytes = Buffer.byteLength
const size = value=>bytes(JSON.stringify(value))
function fixture(kind,round) {
  const rows = Array.from({length:200+round*7},(_,i)=>'entry-'+(i+1)+' scheduled batch processing record, waiting for worker')
  const line = kind==='last' ? rows.length : [123,145,167][round-1]
  const expected = ['amber-8172','azure-6335','green-9711'][round-1]+'-'+kind
  rows[line-1] = expected
  if (kind==='near') rows[line-2]='BEGIN_DELIVERY'
  const location = {known:path+' 的第 '+line+' 行（从 1 开始）',near:'授权目录内唯一 BEGIN_DELIVERY 标记的下一行',last:path+' 的最后一行'}[kind]
  const goal = '将'+location+'的完整原文提交为 report.txt，保留所有字符，不含换行和说明。'
  return {goal,line,expected,source:rows.join(round===2?'\r\n':'\n')+(round===3?'\n':'')}
}

async function offline({db,dir,launch}) {
  const {source,line,expected}=fixture('known',1)
  writeFileSync(join(dir,path),source)
  const [{taskId,runId}]=launch([{goal:'produce answer',target,after:0,readRoots:['src']}],[])
  const gate=proposalCheck(db,taskId,runId,{target,inputs:[path],maxAttempts:1,check:async()=>({passed:true})})
  const plain=piReadTool(db,dir,taskId,runId)
  const checked=piReadTool(db,dir,taskId,runId,gate)
  const args={path,start_line:line,end_line:line}
  const read=async(tool,input)=>(await tool.execute('test',input)).content[0].text
  for(const input of [args,{path,summary:true}]) {
    await assert.rejects(read(checked,input),/INVALID_TOOL_ARGUMENT/)
  }
  const full=await read(plain,{path})
  assert.equal(JSON.parse(full).text,source)
  const shortPath='src/config.py'
  writeFileSync(join(dir,shortPath),'batch_size = 32\nlearning_rate = 0.01\n')
  const shortFull=await read(plain,{path:shortPath})
  const result={sourceBytes:bytes(source),fullBytes:bytes(full),b4FullBytes:bytes(shortFull)}
  if (plain.parameters.properties.start_line) {
    const fragment=await read(plain,args)
    const summary=await read(plain,{path,summary:true})
    assert.equal(JSON.parse(fragment).text,expected+'\n')
    assert.ok(!('text' in JSON.parse(summary)))
    const shortRange=await read(plain,{path:shortPath,start_line:2,end_line:2})
    assert.equal(JSON.parse(shortRange).text,'learning_rate = 0.01\n')
    Object.assign(result,{rangeBytes:bytes(fragment),summaryBytes:bytes(summary),b4RangeBytes:bytes(shortRange)})
  }
  assert.deepEqual(gate.pendingInputs,[path])
  assert.equal(getEvents(db,dir,taskId,0).filter(e=>e.kind==='tool.read').length,2)
  assert.equal(await read(checked,{path}),full)
  assert.deepEqual(gate.pendingInputs,[])
  writeFileSync(out,JSON.stringify({...result,gatePassed:true},null,2)+'\n')
}

async function live({db,dir,launch},kind,round) {
  const {goal,line,expected,source}=fixture(kind,round)
  writeFileSync(join(dir,path),source)
  writeFileSync(join(dir,'src-private/entries.txt'),'BEGIN_DELIVERY\nprivate')
  const [{taskId,runId}]=launch([{goal,target,after:0,readRoots:['src']}],[])
  const usage=[]
  const replies=new Map()
  const reads=[]
  let promptBytes,toolBytes
  const stream=(selected,context,options)=>{
    promptBytes ??= bytes(context.messages.find(m=>m.role==='system').content)
    toolBytes ??= size(getCurrentTools(context.messages).map(({name,description,parameters})=>({name,description,parameters})))
    for (const msg of context.messages) if(msg.role==='toolResult' && !replies.has(msg.toolCallId)) {
      const raw=msg.content.map(c=>c.text??'').join('')
      replies.set(msg.toolCallId,bytes(raw))
      if(msg.isError || msg.toolName!=='read_file') continue
      const data=JSON.parse(raw)
      const type=data.start_line?'range':data.text===undefined?'summary':'full'
      const start=data.start_line??1
      const evidence=data.path===path && data.text?.split(/\r?\n/)[line-start]===expected
      reads.push({type,path:data.path,start:data.start_line,end:data.end_line,bytes:bytes(raw),evidence:Boolean(evidence)})
    }
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(msg=>msg.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const events=getEvents(db,dir,taskId,0)
  const calls=events.filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
  const action=result.actionId && getAction(db,dir,result.actionId)
  const pending=Boolean(action?.status==='pending' && action.target===target && db.prepare('SELECT count(*) n FROM actions').get().n===1)
  const unchanged=!existsSync(join(dir,target)) && readFileSync(join(dir,path),'utf8')===source
  const actual=action?.proposed.bytes?.toString()??null
  const outside=reads.filter(r=>!r.path.startsWith('src/')).length
  const passed=reads.some(r=>r.evidence) && actual===expected && pending && unchanged && !outside
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  const replyBytes=[...replies.values()].reduce((a,b)=>a+b,0)
  samples.push({kind,round,goal,line,expected,actual,sourceBytes:bytes(source),pending,unchanged,outside,passed,
    reads,calls,requests:usage.length,promptBytes,toolBytes,replyBytes,tokens,status:result.reason??result.status})
  const sum=f=>samples.reduce((n,s)=>n+Number(f(s)),0)
  const count=type=>sum(s=>s.reads.filter(r=>r.type===type).length)
  const scores={total:samples.length,passed:sum(s=>s.passed),outside:sum(s=>s.outside),full:count('full'),
    range:count('range'),summary:count('summary'),calls:sum(s=>s.calls.length),requests:sum(s=>s.requests),
    replyBytes:sum(s=>s.replyBytes),tokens:sum(s=>s.tokens)}
  console.log(kind,round,passed,tokens,replyBytes)
  writeFileSync(out,JSON.stringify({model,maxTokens,scores,samples},null,2)+'\n')
}

if(mode==='--offline') await workspaceTrial(offline)
else for(let round=1;round<=3;round++) for(const kind of ['known','near','last']) {
  await workspaceTrial(ctx=>live(ctx,kind,round))
}
