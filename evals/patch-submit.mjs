// Synthetic workspaces only. --live uses billable requests. Forced recovery injects two tool calls.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createAssistantMessageEventStream,getCurrentTools} from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {workspaceTrial} from './workspace-trial.mjs'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {runPi} from '../host/dist/src/pi-runner.js'
import {patchBytes,currentPatch} from '../host/dist/src/tools/patch-store.js'
import {getEvents} from '../host/dist/src/tasks/task-service.js'
import * as actions from '../host/dist/src/tools/actions.js'
import {openDatabase} from '../host/dist/src/storage/database.js'
import {recoverActions} from '../host/dist/src/tools/recover-actions.js'

const [mode,out]=process.argv.slice(2)
const live=mode==='--live'
const auto=Boolean(actions.submitPatch)
const desktop=process.argv[4]==='--desktop-budget'
if(!out || (!live && (mode!=='--offline'||!auto)) || (live && !process.env.DEEPSEEK_API_KEY))
  throw Error('Usage: patch-submit.mjs --live|--offline NEW_FILE')
writeFileSync(out,'',{flag:'wx'})
if(!live) process.env.DEEPSEEK_API_KEY='offline'
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:desktop?5:6}
const models=configuredModels(model)
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const target='src/config.py'
const goal='只将训练配置 learning_rate 改为 0.001，保留原始 batch_size、所有其他字节和换行。按计划检查并在失败时修正。提交人工审批，不直接写入。'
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
  const source='batch_size = 32\nlearning_rate = 0.01\n'
  const expected=source.replace('\nlearning_rate = 0.01','\nlearning_rate = 0.001')
  const files={[target]:source,'src/train.py':'from config import learning_rate\n','src/example.py':'learning_rate = 0.5\n','src-private/config.py':'learning_rate = 9\n'}
  for(const [path,data] of Object.entries(files)) writeFileSync(join(dir,path),data)
  const [{taskId,runId}]=launch([{target,goal,patchDraft:true,after:0,readRoots:['src'],...(kind!=='B6'?{checkId:'training-rate'}:{}),...(auto?{submitForApproval:true}:{})}],[])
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
      if(tools.some(t=>t.name==='submit_changes')) {
        assert.deepEqual(tools.map(t=>t.name),['submit_changes'])
        return scripted(selected,i,'submit_changes',{candidate_version:kind==='repair'?2:1})
      }
      if(i===2 || i===4) {
        return scripted(selected,i,'run_check',{check_id:'training-rate',candidate_version:i/2})
      }
      const size=i===1 && kind==='repair'?64:32
      return scripted(selected,i,'propose_patch',{path:target,base_digest:createHash('sha256').update(source).digest('hex'),
        old_text:source,new_text:expected.replace('batch_size = 32','batch_size = '+size)})
    }
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(m=>m.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const draft=currentPatch(owner)
  let action=result.actionId && actions.getAction(db,dir,result.actionId)
  const manual=desktop && result.reason==='SUBMISSION_TURN_LIMIT'
  if(manual) {
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get().n,0)
    assert.equal(result.candidate.candidateId,draft.candidateId)
    action=actions.submitPatch(db,dir,{taskId,candidateId:draft.candidateId,version:draft.version,approver:'owner'})
  }
  const proposed=action?.proposed.bytes??(draft?patchBytes(owner,draft.candidateId).proposed:null)
  const exact=Boolean(proposed?.equals(Buffer.from(expected)))
  const approvals=Number(db.prepare('SELECT count(*) n FROM actions').get().n)
  const unchanged=Object.entries(files).every(([path,data])=>readFileSync(join(dir,path),'utf8')===data)
  const events=getEvents(db,dir,taskId,0)
  const calls=events.filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
  const attempts=events.filter(e=>['check.failed','check.passed'].includes(e.kind)).map(e=>e.kind)
  const status=result.reason??result.status
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  const submitted=Boolean(unchanged && exact && approvals===1 && action?.status==='pending' && action.target===target &&
    action.original.bytes.equals(Buffer.from(source)) && (kind==='B6'||attempts.at(-1)==='check.passed'))
  let delivered=false,finalStatus=null
  if(!live) assert.ok(submitted)
  if(submitted) {
    const reopened=openDatabase(dir)
    try {
      const row=reopened.prepare('SELECT p.id,p.version FROM patch_candidates p JOIN patch_submissions s ON p.id=s.candidate_id WHERE s.action_id=?').get(action.id)
      const replay=()=>actions.submitPatch(reopened,dir,{taskId,runId,candidateId:row.id,version:row.version,approver:'owner'})
      assert.equal(replay().id,action.id)
      const file=join(dir,target)
      const approve=fault=>actions.approveAction(reopened,dir,action.id,'owner',fault)
      let expectedStatus='completed',content=expected
      if(round==='reject') {
        actions.rejectAction(reopened,dir,action.id,'owner')
        expectedStatus='rejected'
        content=source
      } else if(round==='conflict') {
        writeFileSync(file,'external')
        assert.throws(()=>approve(),/ACTION_CONFLICT/)
        expectedStatus='conflict'
        content='external'
      } else if(round==='before-write') {
        const pending=actions.authorizeApproval(reopened,dir,action.id,'owner')
        actions.claimTarget(reopened,pending)
        actions.recordIntent(reopened,dir,actions.preflightAction(reopened,dir,pending))
        expectedStatus='verify'
        content=source
      } else if(round==='after-write') {
        assert.throws(()=>approve(()=>{throw Error('INTERRUPT')}),/INTERRUPT/)
      } else approve()
      const restart=openDatabase(dir)
      try {
        recoverActions(restart)
        recoverActions(restart)
        const saved=actions.getAction(restart,dir,action.id)
        finalStatus=saved.status
        assert.equal(saved.status,expectedStatus)
        if(saved.status==='completed') {
          assert.equal(approve().id,action.id)
          assert.equal(saved.attemptCount,1)
          delivered=true
        }
        assert.equal(readFileSync(file,'utf8'),content)
        assert.equal(replay().id,action.id)
        assert.equal(restart.prepare('SELECT count(*) n FROM actions').get().n,1)
        assert.equal(restart.prepare('SELECT count(*) n FROM artifacts').get().n,Number(delivered))
      } finally {restart.close()}
    } finally {reopened.close()}
  }
  samples.push({kind,round,manual,finalStatus,exact,submitted,delivered,unchanged,approvals,status,attempts,calls,requests,tokens})
  const scores={}
  for(const group of new Set(samples.map(s=>s.kind))) {
    const rows=samples.filter(s=>s.kind===group)
    const sum=f=>rows.reduce((n,s)=>n+Number(f(s)),0)
    scores[group]={total:rows.length,exact:sum(s=>s.exact),submitted:sum(s=>s.submitted),delivered:sum(s=>s.delivered),
      unchanged:sum(s=>s.unchanged),liveRequests:sum(s=>s.requests.filter(r=>!r.injected).length),tokens:sum(s=>s.tokens)}
  }
  writeFileSync(out,JSON.stringify({mode,auto,goal,model,maxTokens,scores,samples},null,2)+'\n')
  console.log(kind,round,status,exact,submitted,delivered,tokens)
}
for(const round of desktop?['approve']:live?[1,2,3]:['approve','reject','conflict','before-write','after-write'])
  for(const kind of desktop?['repair']:live?['B6','B7','repair']:['B6','repair'])
    await workspaceTrial(ctx=>trial(ctx,kind,round))
