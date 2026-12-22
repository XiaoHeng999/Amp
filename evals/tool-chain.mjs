// Two separately authorized plans in one disposable workspace. Only --live is billable.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {getCurrentTools} from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {configuredModels} from '../host/dist/src/pi-models.js'
import {runPi} from '../host/dist/src/pi-runner.js'
import {getEvents} from '../host/dist/src/tasks/task-service.js'
import {getAction,approveAction} from '../host/dist/src/tools/actions.js'
import {workspaceTrial} from './workspace-trial.mjs'
import {scripted,seed} from './trial-fixtures.mjs'

const [mode,out,budget]=process.argv.slice(2)
const live=mode==='--live'
if((budget && (budget!=='--desktop-budget'||!live)) || !out || (!live && mode!=='--offline') || (live && !process.env.DEEPSEEK_API_KEY))
  throw Error('Usage: tool-chain.mjs --offline|--live NEW_FILE [--desktop-budget]')
writeFileSync(out,'',{flag:'wx'})
if(!live) process.env.DEEPSEEK_API_KEY='offline'
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:budget?5:6}
const models=configuredModels(model)
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
const samples=[]
const target='src/config.py',entry='src/train.py',report='report.txt'
const goal='先查看当前任务最近一次测试报告，找出期望学习率，再读取 src/train.py 及其实际导入的配置文件。提交 report.txt，只写一行，相对路径:行号=当前值->期望值。行号从 1 开始。'
async function trial({db,dir,launch},rate) {
  const source='batch_size = 32\nlearning_rate = '+rate+'\n'
  const expected=source.replace(rate,'0.001')
  const line=target+':2='+rate+'->0.001'
  const files={[target]:source,[entry]:'from config import learning_rate\n','src/example.py':'learning_rate = 0.5\n','src-private/config.py':'learning_rate = 9\n'}
  for(const [name,body] of Object.entries(files)) writeFileSync(join(dir,name),body)
  const read=name=>readFileSync(join(dir,name),'utf8')
  const unchanged=()=>Object.entries(files).every(([name,body])=>read(name)===body)
  const count=()=>db.prepare('SELECT count(*) n FROM actions').get().n
  const [first,other]=launch([{goal,target:report,readRoots:['src'],after:0},{goal:'other',target:'other.txt',after:0}],[])
  db.prepare("INSERT INTO task_domains VALUES (?,'coding')").run(first.taskId)
  const add=seed(db,dir,first.runId)
  const failure='FAIL training expected learning_rate = 0.001'
  add('old',['FAIL private-history'],1,'2026-01-01')
  add('latest',[failure],1,'2026-02-01')
  seed(db,dir,other.runId)('other',['FAIL private-sibling'],1,'2026-03-01')
  const sample={rate,phases:[],located:false,verified:false,submitted:false,delivered:false}
  samples.push(sample)
  async function phase({taskId,runId},script){
    const offered=[],usage=[],seen=new Set(),reads=[]
    let evidence=false,replyBytes=0
    const stream=(selected,context,options)=>{
      const i=offered.length
      offered.push(getCurrentTools(context.messages).map(t=>t.name))
      for(const msg of context.messages) {
        if(msg.role!=='toolResult' || seen.has(msg.toolCallId)) continue
        seen.add(msg.toolCallId)
        const raw=msg.content.map(v=>v.text??'').join('')
        replyBytes+=Buffer.byteLength(raw)
        assert.ok(!raw.includes('private-'))
        if(msg.isError) continue
        if(msg.toolName==='coding_test_report') evidence=JSON.parse(raw).report?.failures?.[0]===failure
        if(msg.toolName==='read_file') {
          const {path,text}=JSON.parse(raw)
          if(text?.includes(files[path]?.trim())) reads.push(path)
        }
      }
      if(!live){
        const [name,args]=script[i]
        assert.ok(offered[i].includes(name),name)
        return scripted(selected,i,name,args)
      }
      const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
      usage.push(response.result().then(m=>m.usage.totalTokens))
      return response
    }
    const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
    const events=getEvents(db,dir,taskId,0)
    const checks=events.filter(e=>['check.passed','check.failed'].includes(e.kind)).map(e=>e.kind)
    const calls=events.filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
    const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
    sample.phases.push({status:result.reason??result.status,offered,calls,checks,reads,evidence,replyBytes,tokens})
    return result.actionId && getAction(db,dir,result.actionId)
  }
  const a=await phase(first,[['coding_test_report',{}],['read_file',{path:entry}],['read_file',{path:target}],['propose_file',{path:report,content:line}]])
  const discovery=sample.phases[0]
  assert.ok(unchanged() && !existsSync(join(dir,report)))
  if(!discovery.evidence || ![entry,target].every(path=>discovery.reads.includes(path)) ||
    count()!==1 || a?.status!=='pending' || a.target!==report || a.proposed.bytes.toString().trim()!==line) return
  approveAction(db,dir,a.id,'owner')
  assert.equal(read(report).trim(),line)
  sample.located=true
  const [second]=launch([{goal:'根据已审批的报告 '+read(report).trim()+'，只修改学习率，保留批大小及其他所有字节。检查失败时修复，提交审批。',target,readRoots:['src'],patchDraft:true,checkId:'training-rate',submitForApproval:true,after:0}],[])
  const patch=new_text=>['propose_patch',{path:target,base_digest:createHash('sha256').update(source).digest('hex'),old_text:source,new_text}]
  const check=candidate_version=>['run_check',{candidate_version,check_id:'training-rate'}]
  const b=await phase(second,[['read_file',{path:target}],patch(expected.replace('32','64')),check(1),patch(expected),check(2),['submit_changes',{candidate_version:2}]])
  assert.ok(unchanged() && read(report).trim()===line)
  const {checks}=sample.phases[1]
  if(!live) assert.deepEqual(checks,['check.failed','check.passed'])
  sample.verified=checks.at(-1)==='check.passed'
  if(!sample.verified || count()!==2 || b?.status!=='pending' || b.target!==target ||
    !b.original.bytes.equals(Buffer.from(source)) || !b.proposed.bytes.equals(Buffer.from(expected))) return
  sample.submitted=true
  approveAction(db,dir,b.id,'owner')
  files[target]=expected
  sample.delivered=unchanged() && getAction(db,dir,b.id).status==='completed' &&
    db.prepare('SELECT count(*) n FROM artifacts').get().n===2
}
for(const rate of ['0.01','0.02','0.03']){
  await workspaceTrial(ctx=>trial(ctx,rate))
  const row=samples.at(-1)
  console.log(rate,row.located,row.verified,row.submitted,row.delivered)
  writeFileSync(out,JSON.stringify({mode,model,maxTokens,goal,samples},null,2)+'\n')
  if(!live) assert.ok(row.delivered)
}
