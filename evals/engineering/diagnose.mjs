// Follow-up only: challenge previously recorded proposals with additional public
// examples, then check repaired versions against a fresh independent probe set.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {createTask,getTask} from '../../host/dist/src/tasks/task-service.js'
import {executeStart} from '../../host/dist/src/tasks/execute-start.js'
import {getAction} from '../../host/dist/src/tools/actions.js'
import {grade} from './sandbox.mjs'

const [flag,old,probes,fresh,out,only]=process.argv.slice(2)
if(flag!=='--live'||!out||!process.env.DEEPSEEK_API_KEY) throw Error('Use --live ORIGINAL_DIR PROBES FRESH NEW_DIR')
process.umask(0o077)
process.env.AMP_DESKTOP_LIVE='deepseek'
process.env.AMP_TASK_MAX_TOKENS='2048'
const load=path=>JSON.parse(readFileSync(path))
const digest=src=>createHash('sha256').update(src).digest('hex')
const cases=load(new URL('cases.json',import.meta.url))
const records=load(join(old,'report.json'))
const previous=load(probes),unseen=load(fresh)
const results=[]
mkdirSync(out)
const config={provider:'deepseek',model:'deepseek-flash',maxTurns:6,credentialRef:'DEEPSEEK_API_KEY'}
for(const c of cases){
  const known=[...c.public,...previous[c.id]]
  const used=new Set([...known,...c.hidden].map(([x])=>JSON.stringify(x)))
  if(unseen[c.id].length!==50||unseen[c.id].some(([x])=>used.has(JSON.stringify(x)))) throw Error('Probe overlap')
  for(const row of records.samples.filter(r=>r.id===c.id && r.attempts.length)){
    if(!Number.isInteger(row.index)) throw Error('Invalid index')
    const name=c.id+'-'+row.index
    if(only && name!==only) continue
    const source=readFileSync(join(old,name,'proposal-'+row.attempts.length+'.py'),'utf8')
    if(digest(source)!==row.attempts.at(-1).hash) throw Error('Hash mismatch')
    const example=(await grade(source,known))
    if(example.passed) continue
    if(results.length>=3) throw Error('Diagnostic budget exhausted')
    const dir=join(out,name),ws=join(dir,'workspace')
    mkdirSync(ws,{recursive:true})
    writeFileSync(join(ws,'spec.txt'),c.spec)
    writeFileSync(join(ws,'previous.py'),source)
    writeFileSync(join(ws,'failures.txt'),example.diagnostic)
    const db=openDatabase(dir)
    try {
      const {taskId}=createTask(db,ws,randomUUID(),'读取 spec.txt、previous.py、failures.txt。查明旧程序在这些反例上失败的原因，提交完整的 solution.py，Python 3.10 标准库 solve(x)，不得读写文件或打印。修复一般规律，禁止为样例写特例。')
      const attempts=[]
      const result=await executeStart(db,ws,getTask(db,ws,taskId),{},'evaluator',true,config,[],{
        target:'solution.py',inputs:['spec.txt','previous.py','failures.txt'],maxAttempts:3,
        async check(code,signal){
          const verdict=await grade(code,known,signal)
          attempts.push({hash:digest(code),...verdict})
          writeFileSync(join(dir,'proposal-'+attempts.length+'.py'),code)
          return verdict
        }
      })
      const action=result.actionId && getAction(db,ws,result.actionId)
      const pending=action?.status==='pending' && action.target==='solution.py' && digest(action.proposed.bytes)===attempts.at(-1)?.hash
      const heldout=pending ? await grade(action.proposed.bytes.toString(),[...c.hidden,...unseen[c.id]]) : null
      results.push({name,original:digest(source),attempts,status:result.status,reason:result.reason,heldout})
      writeFileSync(join(out,'diagnosis.json'),JSON.stringify(results,null,2))
      console.log(name,result.status,heldout?.passed)
    } finally {db.close()}
  }
}
