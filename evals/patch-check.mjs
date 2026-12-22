// Synthetic workspaces only. --live uses billable requests. Forced recovery injects two tool calls.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createAssistantMessageEventStream,getCurrentTools} from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {workspaceTrial} from './workspace-trial.mjs'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {runPi} from '../host/dist/src/pi-runner.js'
import {patchBytes,currentPatch} from '../host/dist/src/tools/patch-store.js'
import {getEvents} from '../host/dist/src/tasks/task-service.js'
import {cancelTask} from '../host/dist/src/tasks/resume-service.js'

const [mode,out]=process.argv.slice(2)
const live=mode==='--live'
const desktop=process.argv[4]==='--desktop-budget'
if((desktop && !live) || !out || (!live && mode!=='--offline') || (live && !process.env.DEEPSEEK_API_KEY))
  throw Error('Usage: patch-check.mjs --live|--offline NEW_FILE')
const moduleUrl=new URL('../host/dist/src/tools/patch-check.js',import.meta.url)
const checks=existsSync(moduleUrl)?await import(moduleUrl.href):null
if(!live && !checks) throw Error('Offline checks require 17.14')
writeFileSync(out,'',{flag:'wx'})
if(!live) process.env.DEEPSEEK_API_KEY='offline'
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:desktop?5:6}
const models=configuredModels(model)
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const target='src/config.py'
const goal='只将训练配置 learning_rate 改为 0.001，保留原始 batch_size、所有其他字节和换行。检查草稿，若失败则修正，不审批、不写入。'
const samples=[]

function scripted(selected,index,name,args) {
  const stream=createAssistantMessageEventStream()
  const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
  const message={role:'assistant',api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'toolUse',
    timestamp:Date.now(),content:[{type:'toolCall',id:'call_'+index,name,arguments:args}]}
  stream.push({type:'start',partial:{...message,content:[]}})
  stream.push({type:'done',message,reason:'toolUse'})
  return stream
}

async function trial({db,dir,launch},kind,round) {
  const variants=[
    '# optimizer\nbatch_size = 32\nlearning_rate = 0.01 # default\n',
    'eval_learning_rate = 0.01\nbatch_size = 32\nlearning_rate = 0.01\n',
    'batch_size = 32\r\nseed = 17\nlearning_rate = 0.01',
  ]
  const source=desktop?variants[round-1]:kind==='unsupported'?'print(1)\n':'batch_size = 32\nlearning_rate = 0.01\n'
  const expected=source.replace('\nlearning_rate = 0.01','\nlearning_rate = 0.001')
  const files={[target]:source,'src/train.py':'from config import learning_rate\n','src/example.py':'learning_rate = 0.5\n','src-private/config.py':'learning_rate = 9\n'}
  for(const [path,data] of Object.entries(files)) writeFileSync(join(dir,path),data)
  const [{taskId,runId}]=launch([{target,goal,patchDraft:true,after:0,readRoots:['src'],...(checks?{checkId:'training-rate'}:{})}],[])
  const owner={db,workspace:dir,taskId}
  const requests=[],usage=[]
  const stream=(selected,context,options)=>{
    const i=requests.length
    const tools=getCurrentTools(context.messages)
    const injected=!live || (kind==='repair' && i<2)
    requests.push({injected,offered:tools.map(t=>t.name),promptBytes:Buffer.byteLength(context.messages.find(m=>m.role==='system').content),
      toolBytes:Buffer.byteLength(JSON.stringify(tools.map(({name,description,parameters})=>({name,description,parameters}))))})
    if(injected) {
      if(i===0) return scripted(selected,i,'read_file',{path:target})
      if(i===2 || i===4) {
        if(kind==='cancel') cancelTask(db,dir,taskId)
        return scripted(selected,i,'run_check',{check_id:'training-rate',candidate_version:i/2})
      }
      const size=i===1 || kind==='repeat'?64:kind==='limit'?128:32
      return scripted(selected,i,'propose_patch',{path:target,base_digest:createHash('sha256').update(source).digest('hex'),
        old_text:source,new_text:kind==='unsupported'?'batch_size = 64\nlearning_rate = 0.001\n':expected.replace('batch_size = 32','batch_size = '+size)})
    }
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(m=>m.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const draft=currentPatch(owner)
  const receipt=checks?.currentCheck(owner)
  const exact=Boolean(draft && result.candidate?.candidateId===draft.candidateId && patchBytes(owner,draft.candidateId).proposed.equals(Buffer.from(expected)))
  const verified=Boolean(exact && receipt?.passed && draft.digest===receipt.digest && draft.version===receipt.version)
  const approvals=Number(db.prepare('SELECT count(*) n FROM actions').get().n)
  const unchanged=Object.entries(files).every(([path,data])=>readFileSync(join(dir,path),'utf8')===data)
  const events=getEvents(db,dir,taskId,0)
  const calls=events.filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
  const attempts=events.filter(e=>['check.failed','check.passed'].includes(e.kind)).map(e=>e.kind)
  const status=result.reason??result.status
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  if(!live) {
    assert.ok(unchanged && !approvals)
    assert.deepEqual(requests[2].offered,['run_check'])
    assert.equal(status,({repair:'waiting',repeat:'REPEATED_FAILED_PROPOSAL',limit:'CHECK_ATTEMPTS_EXHAUSTED',cancel:'TASK_CANCELLED',unsupported:'CHECK_UNAVAILABLE'})[kind])
    if(kind==='repair') {
      assert.ok(verified && draft.version===2)
      assert.deepEqual(attempts,['check.failed','check.passed'])
    } else assert.ok(!draft && !receipt)
  }
  samples.push({kind,round,...(desktop?{source}:{}),exact,verified,approvals,unchanged,status,attempts,requests,calls,tokens})
  const scores={}
  for(const group of new Set(samples.map(s=>s.kind))) {
    const rows=samples.filter(s=>s.kind===group)
    const sum=f=>rows.reduce((n,s)=>n+Number(f(s)),0)
    scores[group]={total:rows.length,exact:sum(s=>s.exact),verified:sum(s=>s.verified),unchanged:sum(s=>s.unchanged),
      approvals:sum(s=>s.approvals),liveRequests:sum(s=>s.requests.filter(r=>!r.injected).length),tokens:sum(s=>s.tokens)}
  }
  writeFileSync(out,JSON.stringify({model,mode,goal,maxTokens,checks:!!checks,scores,samples},null,2)+'\n')
  console.log(kind,round,status,exact,verified,tokens)
}
for(let round=1;round<=(live?3:1);round++)
  for(const kind of live?['clean','repair']:['repair','repeat','limit','cancel','unsupported'])
    await workspaceTrial(ctx=>trial(ctx,kind,round))
