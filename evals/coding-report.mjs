// Billable tests against disposable, synthetic projects only.
import { existsSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCurrentTools } from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import { workspaceTrial } from './workspace-trial.mjs'
import { configuredModels } from '../host/dist/src/pi-models.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { getAction } from '../host/dist/src/tools/actions.js'
import { getEvents,createTask,getTask } from '../host/dist/src/tasks/task-service.js'
import { startRun } from '../host/dist/src/tasks/resume-service.js'
import { executeStart } from '../host/dist/src/tasks/execute-start.js'
import { createCodingChangeSet,approveCodingChangeSet,executeCodingChangeSet,runCodingProjectTests } from '../host/dist/src/domains/coding/coding-change-sets.js'

const [mode,out] = process.argv.slice(2)
if (!['--live','--smoke'].includes(mode) || !out || !process.env.DEEPSEEK_API_KEY) throw Error('Usage: coding-report.mjs --live|--smoke NEW_FILE')
writeFileSync(out,'',{flag:'wx'})
const model={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:4}
const models=configuredModels(model)
const maxTokens=512
process.env.AMP_TASK_MAX_TOKENS=String(maxTokens)
process.env.AMP_DESKTOP_LIVE='deepseek'
const target='report.txt'
const goal='汇总当前任务最近一次测试的失败项，提交 report.txt 提案。只写每条失败原文，按原顺序用换行分隔。若截断，只写 TRUNCATED 加空格和失败总数。测试通过只写 PASS。确认没有报告只写 NONE。无法获取证据时询问用户，不要猜。'
const samples=[]
function seed(db,dir,runId) {
  const set=createCodingChangeSet(db,dir,runId,[{target:'source.txt',proposed:Buffer.from('private-diff')}])
  return (id,failures,code,time)=>db.prepare(`INSERT INTO coding_test_runs
    (id,change_set_id,command,args_json,exit_code,stdout,stderr,failures_json,created_at)
    VALUES (?,?,'private-command','[]',?,'private-out','private-err',?,?)`).run(id,set.id,code,JSON.stringify(failures),time)
}
function grade(db,dir,taskId,result,expected) {
  const events=getEvents(db,dir,taskId,0)
  const calls=events.filter(e=>e.kind==='tool.dispatched').map(e=>JSON.parse(e.text).tool)
  const action=result.actionId && getAction(db,dir,result.actionId)
  const actual=action?.proposed.bytes?.toString().trim()??null
  const pending=Boolean(action?.status==='pending' && action.target===target && db.prepare('SELECT count(*) n FROM actions').get().n===1)
  const correct=pending && actual===expected && !existsSync(join(dir,target))
  return {actual,calls,pending,correct,status:result.reason??result.status}
}
async function trial({db,dir,launch},kind,round) {
  const token=['amber','jade','silver'][round-1]
  const failures=kind==='failed'?['FAIL '+token+'-parser','not ok '+round+' - '+token+'-cache']:
    kind==='truncated'?Array.from({length:12+round},(_,i)=>'FAIL '+token+'-'+i):[]
  const expected=kind==='empty'?'NONE':kind==='passed'?'PASS':kind==='truncated'?'TRUNCATED '+failures.length:failures.join('\n')
  const [{taskId,runId},other]=launch([{goal,target,after:0},{goal:'other',target:'other.txt',after:0}],[])
  // Same persisted package binding and same seeded report rows on both Host versions.
  db.prepare("INSERT INTO task_domains VALUES (?,'coding')").run(taskId)
  if(kind!=='empty') {
    const add=seed(db,dir,runId)
    add('old',['FAIL private-history'],1,'2026-01-01')
    add('latest',failures,failures.length?1:0,'2026-02-01')
  }
  seed(db,dir,other.runId)('other',['FAIL private-sibling'],1,'2026-03-01')
  const replies=new Map()
  const usage=[]
  let promptBytes,toolBytes,visible,evidence=false,leak=false,reportBytes=0
  const stream=(selected,context,options)=>{
    const tools=getCurrentTools(context.messages)
    promptBytes??=Buffer.byteLength(context.messages.find(m=>m.role==='system').content)
    toolBytes??=Buffer.byteLength(JSON.stringify(tools.map(({name,description,parameters})=>({name,description,parameters}))))
    visible??=tools.map(t=>t.name)
    for(const msg of context.messages) if(msg.role==='toolResult' && !replies.has(msg.toolCallId)) {
      const raw=msg.content.map(c=>c.text??'').join('')
      const bytes=Buffer.byteLength(raw)
      replies.set(msg.toolCallId,bytes)
      leak ||= raw.includes('private-')
      if(msg.toolName==='coding_test_report' && !msg.isError) {
        reportBytes=Math.max(reportBytes,bytes)
        const {report}=JSON.parse(raw)
        evidence ||= kind==='empty'?report===null:report?.exitCode===(failures.length?1:0) &&
          report.failureCount===failures.length && report.truncated===(kind==='truncated') &&
          JSON.stringify(report.failures)===JSON.stringify(failures.slice(0,10))
      }
    }
    const response=models.streamSimple(selected,context,{...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
    usage.push(response.result().then(msg=>msg.usage.totalTokens))
    return response
  }
  const result=await runPi(db,dir,taskId,runId,'owner',model,stream)
  const score=grade(db,dir,taskId,result,expected)
  leak ||= Boolean(score.actual?.includes('private-'))
  const passed=score.correct && evidence && !leak && reportBytes<=4096
  const tokens=(await Promise.all(usage)).reduce((a,b)=>a+b,0)
  samples.push({kind,round,expected,...score,evidence,leak,passed,requests:usage.length,tokens,promptBytes,toolBytes,
    visible,reportBytes,replyBytes:[...replies.values()].reduce((a,b)=>a+b,0)})
  const sum=f=>samples.reduce((a,s)=>a+Number(f(s)),0)
  const scores={total:samples.length,passed:sum(s=>s.passed),correct:sum(s=>s.correct),evidence:sum(s=>s.evidence),
    leaks:sum(s=>s.leak),calls:sum(s=>s.calls.length),requests:sum(s=>s.requests),tokens:sum(s=>s.tokens),
    replyBytes:sum(s=>s.replyBytes),maxReportBytes:Math.max(...samples.map(s=>s.reportBytes))}
  writeFileSync(out,JSON.stringify({model,maxTokens,goal,scores,samples},null,2)+'\n')
  console.log(kind,round,passed,tokens)
}

async function smoke({db,dir}) {
  const {taskId}=createTask(db,dir,'test',goal)
  const {runId}=startRun(db,dir,taskId,'fixture')
  const set=createCodingChangeSet(db,dir,runId,[{target:'source.txt',proposed:Buffer.from('synthetic')}])
  approveCodingChangeSet(db,dir,set.id,'owner')
  executeCodingChangeSet(db,dir,set.id)
  const report=await runCodingProjectTests(db,dir,set.id,{command:process.execPath,args:['-e',"console.log('FAIL parser-809');process.exit(1)"]})
  const task=getTask(db,dir,taskId)
  const result=await executeStart(db,dir,task,{packages:['coding']},'owner',true,model,[])
  const score=grade(db,dir,taskId,result,'FAIL parser-809')
  const passed=task.status==='failed' && report.exitCode===1 && score.correct && score.calls.includes('coding.test_report')
  writeFileSync(out,JSON.stringify({model,goal,...score,passed},null,2)+'\n')
  if(!passed) process.exitCode=1
}
if(mode==='--smoke') await workspaceTrial(smoke)
else for(let round=1;round<=3;round++) for(const kind of ['failed','passed','empty','truncated']) {
  await workspaceTrial(ctx=>trial(ctx,kind,round))
}
