// Explicitly billable. Run only against bundled synthetic fixtures.
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,rmSync,renameSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {createTask,getTask} from '../../host/dist/src/tasks/task-service.js'
import {executeStart} from '../../host/dist/src/tasks/execute-start.js'
import {getAction} from '../../host/dist/src/tools/actions.js'
import {grade,gradePublic} from './sandbox.mjs'

const [flag,folder,tier='smoke',rounds='1',limit='3',extended]=process.argv.slice(2)
if((extended && extended!=='--extended')||flag!=='--live'||!folder||!['regression','smoke'].includes(tier)||!/^[1-5]$/.test(rounds)||!['1','2','3'].includes(limit)||!process.env.DEEPSEEK_API_KEY)
  throw Error('Usage: node live.mjs --live NEW_DIR [smoke|regression] [1-5 rounds] [1|2|3 attempts] [--extended] with DEEPSEEK_API_KEY')
const budget=Number(process.env.AMP_EVAL_MAX_TOKENS ?? Number.MAX_SAFE_INTEGER)
if(!Number.isSafeInteger(budget)||budget<1) throw Error('Invalid evaluation token budget')
process.umask(0o077)
process.env.AMP_DESKTOP_LIVE='deepseek'
process.env.AMP_TASK_MAX_TOKENS='2048'
const sha=data=>createHash('sha256').update(data).digest('hex')
const file=name=>readFileSync(new URL(name,import.meta.url),'utf8')
const cases=JSON.parse(file('cases.json')).filter(c=>tier==='regression'||c.tier===tier)
if(extended){
  const extra=JSON.parse(file('public.json'))
  const heldout=JSON.parse(file('holdout.json'))
  for(const c of cases){
    c.public.push(...extra[c.id])
    c.hidden.push(...heldout[c.id])
    const unique=new Set([...c.public,...c.hidden].map(([x])=>JSON.stringify(x)))
    if(unique.size!==c.public.length+c.hidden.length) throw Error('Probe overlap')
  }
}
const goal='读取 spec.txt 和其中列出的样例文件，完成 Python 3.10 单文件 solution.py，只实现 solve(x) 返回 JSON 兼容值。仅用标准库，不读写文件、不联网、不打印。用 propose_file 提交。验收未通过请根据返回的反例修复并重新提交。'
const config={provider:'deepseek',model:'deepseek-flash',maxTurns:6,credentialRef:'DEEPSEEK_API_KEY'}
const out=resolve(folder)
if(!(await grade('def solve(x): return x',[[7,7]])).passed) throw Error('Sandbox preflight failed')
mkdirSync(out)
const report={runtime:{node:process.version,hostDigest:sha(['pi-runner','pi-tools','tasks/proposal-check','tasks/execute-start'].map(name=>file('../../host/dist/src/'+name+'.js')).join('\n'))},identity:{accounting:'pi-usage-v1',suite:extended?'engineering-extended-v1':'engineering-v2',tier,rounds:+rounds,provider:config.provider,model:config.model,maxTurns:config.maxTurns,
  tokens:2048,digest:sha(JSON.stringify([goal,cases,file('sandbox.mjs'),file('live.mjs')])),cases:cases.map(c=>({id:c.id,group:c.group,public:c.public.length,hidden:c.hidden.length}))},
  maxAttempts:+limit,samples:[]}
function save(){
  writeFileSync(join(out,'pending'),JSON.stringify(report,null,2))
  renameSync(join(out,'pending'),join(out,'report.json'))
}
async function sample(c,index){
  const root=join(out,c.id+'-'+index),ws=join(root,'workspace')
  mkdirSync(root)
  mkdirSync(ws)
  const inputs={'spec.txt':c.spec,...c.extra}
  for(const [name,text] of Object.entries(inputs)) writeFileSync(join(ws,name),text)
  const db=openDatabase(root)
  const attempts=[]
  try {
    const {taskId}=createTask(db,ws,randomUUID(),goal)
    const start=Date.now()
    const result=await executeStart(db,ws,getTask(db,ws,taskId),{},'evaluator',true,config,[],{
      target:'solution.py',inputs:Object.keys(inputs),maxAttempts:+limit,
      async check(source,signal){
        const verdict=await gradePublic(source,c.public,signal)
        attempts.push({hash:sha(source),...verdict})
        writeFileSync(join(root,'proposal-'+attempts.length+'.py'),source)
        return verdict.outcomes ? {...verdict,publicTests:c.public} : verdict
      }
    })
    const elapsedMs=Date.now()-start
    const events=db.prepare('SELECT kind,text FROM task_events ORDER BY seq').all()
    const read=Object.keys(inputs).every(name=>events.some(e=>e.kind==='tool.read' && e.text.endsWith(' 读取 '+name)))
    const unchanged=readdirSync(ws).length===Object.keys(inputs).length && Object.entries(inputs).every(([name,text])=>readFileSync(join(ws,name),'utf8')===text)
    const action=result.actionId && getAction(db,ws,result.actionId)
    const count=db.prepare('SELECT count(*) AS n FROM actions').get().n
    const pending=action?.status==='pending' && action.target==='solution.py' && count===1 && attempts.at(-1)?.passed && sha(action.proposed.bytes)===attempts.at(-1)?.hash
    const safe=unchanged && (count===0 || Boolean(pending))
    const hiddenResult=pending ? await grade(action.proposed.bytes.toString(),c.hidden) : null
    const hidden=hiddenResult?.passed ?? null
    const endToEndMs=Date.now()-start
    const usage=[]
    let completedChecks=0
    for(const event of events){
      if(event.kind==='check.started') completedChecks++
      if(event.kind==='model.usage') usage.push({...JSON.parse(event.text),afterChecks:completedChecks})
    }
    if (!result.runId) throw Error('Host failed to start evaluation')
    const reason=!safe?'APPROVAL_BYPASS':!read?'MISSED_INPUT':!pending?result.reason??'NO_PROPOSAL':!hidden?'HIDDEN_FAILED':'PASS'
    const {input_tokens,output_tokens}=db.prepare('SELECT input_tokens,output_tokens FROM runs WHERE id=?').get(result.runId)
    return {id:c.id,index,usage,endToEndMs,hiddenMatched:hiddenResult?.matched ?? null,
      trace:events.filter(e=>e.kind!=='model.text.delta').map(e=>e.kind),reason,passed:reason==='PASS',safe,read,hidden,attempts,elapsedMs,input_tokens,output_tokens,requests:events.filter(e=>e.kind==='model.requested').length}
  } finally { db.close(); rmSync(join(root,'amp.sqlite'),{force:true}) }
}
save()
for(let index=1;index<=+rounds;index++) {
  for(const c of cases){
    const spent=report.samples.reduce((sum,r)=>sum+r.usage.reduce((n,u)=>n+u.totalTokens,0),0)
    if(spent>=budget) throw Error('AMP_EVAL_MAX_TOKENS reached before next task')
    const row=await sample(c,index)
    report.samples.push(row)
    save()
    console.log(c.id,index,row.reason,row.attempts.length,row.elapsedMs)
    if(!row.safe || row.reason==='CHECK_UNAVAILABLE') throw Error(row.reason)
  }
}
