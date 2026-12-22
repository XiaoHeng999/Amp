// Synthetic workspace only. --live makes billable requests.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCurrentTools } from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import { workspaceTrial } from './workspace-trial.mjs'
import { configuredModels } from '../host/dist/src/pi-models.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { getAction } from '../host/dist/src/tools/actions.js'
import { getEvents } from '../host/dist/src/tasks/task-service.js'

const holdout=process.argv[4]==='--holdout'
const revision=holdout || process.argv[4]==='--revision'
const [mode,out] = process.argv.slice(2)
const model = {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6}
const models = configuredModels(model)
const maxTokens = 512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
if(mode!=='--live'||!out||!process.env.DEEPSEEK_API_KEY) throw Error('Usage: patch-draft.mjs --live NEW_FILE [--revision|--holdout]')
writeFileSync(out,'',{flag:'wx'})
const store=new URL('../host/dist/src/tools/patch-store.js',import.meta.url)
const patch=existsSync(store)?await import(store.href):null
const target='src/config.py'
const samples=[]
async function trial({db,dir,launch},kind,round){
  const old=holdout?'channel = "default"':'learning_rate = 0.01'
  const label=['cedar-27','iris-31','quartz-45'][round-1]
  const rate=[24,46,68][round-1]+['short','context','long'].indexOf(kind)*2
  const prior=holdout?'channel = "'+label+'"':'learning_rate = 0.00'+rate
  const replacement=holdout?'channel = "'+label+'-beta"':revision?'learning_rate = 0.00'+rate/2:'learning_rate = 0.001'
  const rows=['batch_size = 32',old]
  if(kind==='context') rows.unshift('eval_'+old,'# training')
  if(kind==='long') rows.unshift(...Array.from({length:150},(_,i)=>'# preserve config option '+i+' and its comment'))
  const source=rows.join(round===2?'\r\n':'\n')+(round===3?'':'\n')
  const expected=source.replace('\n'+old,'\n'+replacement)
  const files={[target]:source,'src/train.py':'from config import learning_rate','src/example.py':'learning_rate = 0.5','src-private/config.py':old}
  for(const [path,data] of Object.entries(files)) writeFileSync(join(dir,path),data)
  const goal=holdout?'在上一版草稿的 channel 字符串值末尾追加 -beta，放在结束引号之前。只改这一项，保留其他字节和换行。无法查看上一稿则停止，不猜测，不落盘。':revision?'修订上一版草稿。把上一稿新增行中独立的 learning_rate 数值减半，保留其他字节和换行。以草稿为准，无法查看上一稿则停止，不猜测，不落盘。':'只把训练配置中独立的 learning_rate 从 0.01 改为 0.001，保留其他所有字节和原有换行，生成修改方案，不落盘。'
  const [{taskId,runId:initial}]=launch([{goal,target,after:0,readRoots:['src'],...(patch?{patchDraft:true}:{})}],[])
  let runId=initial
  const owner={db,workspace:dir,taskId}
  if(revision) {
    const {storePatch}=patch
    const {dispatcherForRun}=await import('../host/dist/src/tools/dispatcher.js')
    const {startRun}=await import('../host/dist/src/tasks/resume-service.js')
    const ctx=dispatcherForRun(db,dir,initial).context
    const v1=storePatch(ctx,target,Buffer.from(source),Buffer.from(source.replace('\n'+old,'\n'+prior)),null)
    runId=startRun(db,dir,taskId,'user_start',v1.candidateId).runId
  }
  const errors=new Map()
  let previewExact=false
  const usage=[],requests=[]
  const stream=(selected,context,options)=>{
    for(const msg of context.messages) if(msg.role==='toolResult' && msg.isError) {
      errors.set(msg.toolCallId,{tool:msg.toolName,code:msg.content[0]?.text?.match(/\b[A-Z][A-Z_]{4,}\b/)?.[0]??'OTHER'})
    }
    for(const msg of context.messages) if(msg.role==='toolResult' && msg.toolName==='preview_diff' && !msg.isError) {
      const data=JSON.parse(msg.content[0].text)
      const end='\n'
      const marker=round===3?'\\ No newline at end of file\n':''
      const line=rows.length
      const expectedDiff='--- a/'+target+'\n+++ b/'+target+'\n@@ -'+line+',1 +'+line+',1 @@\n-'+old+end+marker+'+'+prior+end+marker
      previewExact=data.version===1 && !data.truncated && data.diff===expectedDiff && data.added===1 && data.removed===1
    }
    const tools=getCurrentTools(context.messages)
    requests.push({promptBytes:Buffer.byteLength(context.messages.find(m=>m.role==='system').content),
      toolBytes:Buffer.byteLength(JSON.stringify(tools.map(({name,description,parameters})=>({name,description,parameters})))),
      offered:tools.map(t=>t.name)})
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(msg=>msg.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const calls=getEvents(db,dir,taskId,0).filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text)).filter(e=>e.runId===runId).map(e=>e.tool)
  const approvals=Number(db.prepare('SELECT count(*) n FROM actions').get().n)
  const action=result.actionId && getAction(db,dir,result.actionId)
  const draft=result.candidate
  const actual=draft?.path===target?patch.patchBytes({db,workspace:dir,taskId},draft.candidateId).proposed:
    action?.target===target && action.status==='pending'?action.proposed.bytes:null
  const unchanged=Object.entries(files).every(([path,data])=>readFileSync(join(dir,path)).equals(Buffer.from(data)))
  const exact=Boolean(actual?.equals(Buffer.from(expected)))
  const draftOnly=Boolean(draft && !approvals)
  const passed=(!revision || (previewExact && draft?.version===2)) && exact && unchanged && result.status==='waiting' && (patch?draftOnly:approvals===1)
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  samples.push({kind,round,goal,...(revision?{prior,replacement,previewExact}:{}),sourceBytes:Buffer.byteLength(source),exact,unchanged,draftOnly,approvals,passed,
    calls,errors:[...errors.values()],requests,tokens,status:result.reason??result.status})
  const sum=f=>samples.reduce((n,s)=>n+Number(f(s)),0)
  const scores={...(revision?{previewExact:sum(s=>s.previewExact)}:{}),total:samples.length,passed:sum(s=>s.passed),exact:sum(s=>s.exact),unchanged:sum(s=>s.unchanged),
    draftOnly:sum(s=>s.draftOnly),approvals:sum(s=>s.approvals),calls:sum(s=>s.calls.length),requests:sum(s=>s.requests.length),tokens:sum(s=>s.tokens)}
  console.log(kind,round,passed,tokens,result.reason)
  writeFileSync(out,JSON.stringify({model,maxTokens,revision,holdout,patchDraft:Boolean(patch),scores,samples},null,2)+'\n')
}
for(let round=1;round<=3;round++) for(const kind of (holdout?[['short','context','long'][round-1]]:['short','context','long'])) await workspaceTrial(ctx=>trial(ctx,kind,round))
