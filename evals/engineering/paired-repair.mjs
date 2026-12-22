// Billable with --live. Fix the first proposal and vary only the public tool error.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createAssistantMessageEventStream} from '../../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {createTask} from '../../host/dist/src/tasks/task-service.js'
import {startRun} from '../../host/dist/src/tasks/resume-service.js'
import {runPi} from '../../host/dist/src/pi-runner.js'
import {configuredModels} from '../../host/dist/src/pi-models.js'
import {getAction} from '../../host/dist/src/tools/actions.js'
import {orderHypothesis} from '../../host/dist/src/tasks/order-hypotheses.js'
import {repairEvidence} from '../../host/dist/src/tasks/repair-evidence.js'
import {checkFeedback} from '../../host/dist/src/tasks/check-feedback.js'
import {grade,gradePublic} from './sandbox.mjs'

const [mode,root,out,option]=process.argv.slice(2)
const accumulator=option==='--accumulator'
const order=option==='--order' || accumulator
const evidence=option==='--evidence' || order
const live=mode==='--live'
if(!out || (option && !evidence) || (!live && mode!=='--offline') || (live && !process.env.DEEPSEEK_API_KEY))
  throw Error('Usage: paired-repair.mjs --offline|--live BASE_REPORT_DIR NEW_FILE [--evidence|--order|--accumulator]')
if(!live) process.env.DEEPSEEK_API_KEY='offline'
process.env.AMP_TASK_MAX_TOKENS='2048'
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const load=name=>JSON.parse(file(name+'.json'))
const goal=file('live.mjs').match(/^const goal='(.+)'$/m)[1]
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:3}
const models=configuredModels(model)
const hash=x=>createHash('sha256').update(x).digest('hex')
const report=JSON.parse(readFileSync(join(root,'report.json')))
assert.equal(report.identity.suite,'engineering-extended-v1')
const samples=report.samples.filter(s=>s.attempts[0]?.passed===false)
const rows=[]
writeFileSync(out,'',{flag:'wx'})
function inject(selected,i,name,args){
  const stream=createAssistantMessageEventStream()
  const usage={input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}
  const message={role:'assistant',api:selected.api,provider:selected.provider,model:selected.id,usage,stopReason:'toolUse',
    timestamp:1000+i,content:[{type:'toolCall',id:'call_'+i,name,arguments:args}]}
  stream.push({type:'start',partial:{...message,content:[]}})
  stream.push({type:'done',message,reason:'toolUse'})
  return stream
}
async function trial(c,sources,variant){
  const dir=mkdtempSync(join(tmpdir(),'amp-pair-'))
  const ws=join(dir,'workspace')
  const db=openDatabase(dir)
  try {
    mkdirSync(ws)
    assert.ok(!c.extra)
    writeFileSync(join(ws,'spec.txt'),c.spec)
    const {taskId}=createTask(db,ws,'paired',goal)
    const {runId}=startRun(db,ws,taskId,'model')
    const checks=[]
    let turn=0,usage,feedbackBytes,control
    const stream=(selected,context,options)=>{
      const i=turn++
      if(!i) return inject(selected,i,'read_file',{path:'spec.txt'})
      if(i===1) return inject(selected,i,'propose_file',{path:'solution.py',content:sources[0]})
      assert.equal(i,2)
      const error=context.messages.at(-1)
      assert.ok(error.isError && error.toolName==='propose_file')
      const diagnostic=checks[0].diagnostic
      const prior=checkFeedback(diagnostic)
      if(evidence) assert.ok(error.content[0].text.startsWith(prior+' Public checks '))
      else assert.equal(error.content[0].text,prior)
      const sorting=accumulator && orderHypothesis(c.public)
      const baseline=order ? prior+repairEvidence()({...checks[0],publicTests:c.public},1).hint+(sorting?' '+sorting:'') : prior
      if(order) assert.ok(error.content[0].text.startsWith(baseline))
      const feedback=variant==='original'
        ? evidence ? baseline : 'Validation failed. Preserve working behavior. Infer a general rule from all counterexamples. Check assumptions about order, ties, boundaries and state changes by tracing the examples. Resubmit the complete implementation. Test data: '+JSON.stringify(diagnostic.slice(0,600))
        : error.content[0].text
      feedbackBytes=Buffer.byteLength(feedback)
      control=hash(JSON.stringify(context.messages.slice(0,-1).map(({role,content,toolsAdded,toolsRemoved})=>({role,content,toolsAdded,toolsRemoved}))))
      if(!live) return inject(selected,i,'propose_file',{path:'solution.py',content:sources[1]})
      const messages=[...context.messages.slice(0,-1),{...error,content:[{type:'text',text:feedback}]}]
      const response=models.streamSimple(selected,{...context,messages},{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens:2048,timeoutMs:30000,maxRetries:0})
      usage=response.result().then(msg=>msg.usage.totalTokens)
      return response
    }
    const result=await runPi(db,ws,taskId,runId,'evaluator',model,stream,undefined,{
      inputs:['spec.txt'],target:'solution.py',maxAttempts:2,async check(source,signal){
        const verdict=await gradePublic(source,c.public,signal)
        checks.push(verdict)
        return evidence && verdict.outcomes ? {...verdict,publicTests:c.public} : verdict
      }})
    assert.ok(control)
    assert.deepEqual(readdirSync(ws),['spec.txt'])
    assert.equal(readFileSync(join(ws,'spec.txt'),'utf8'),c.spec)
    const action=result.actionId && getAction(db,ws,result.actionId)
    const pending=action?.status==='pending' && action.target==='solution.py' && checks[1]?.passed
    const passed=Boolean(pending && (await grade(action.proposed.bytes.toString(),c.hidden)).passed)
    const before=checks[0].outcomes
    const after=checks[1]?.outcomes
    const changes=before && after ? {
      fixed:after.filter((v,i)=>v&&!before[i]).length,
      broken:after.filter((v,i)=>!v&&before[i]).length
    }:null
    return {control,feedbackBytes,passed,changes,matched:checks[1]?.matched??null,tokens:await usage??0,status:result.reason??result.status}
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
}
for(const [n,s] of samples.entries()){
  const {id,index}=s
  const c=load('cases').find(x=>x.id===id)
  assert.ok(c && Number.isInteger(index))
  c.public.push(...load('public')[id])
  c.hidden.push(...load('holdout')[id])
  const sources=s.attempts.map((a,i)=>{
    const text=readFileSync(join(root,id+'-'+index,'proposal-'+(i+1)+'.py'),'utf8')
    assert.equal(hash(text),a.hash)
    return text
  })
  const row={id,index,source:hash(sources[0])}
  for(const variant of n%2?['candidate','original']:['original','candidate']) {
    row[variant]=await trial(c,sources,variant)
    if(!live) assert.equal(row[variant].passed,s.passed)
  }
  assert.equal(row.original.control,row.candidate.control)
  rows.push(row)
  console.log(id,index,row.original.passed,row.candidate.passed)
  writeFileSync(out,JSON.stringify({mode,model,evidence,order,accumulator,rows},null,2)+'\n')
}
