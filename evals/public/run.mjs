// Only the original task prompt and signature are placed in each temporary workspace.
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {openDatabase} from '../../host/dist/src/storage/database.js'
import {createTask,getTask} from '../../host/dist/src/tasks/task-service.js'
import {executeStart} from '../../host/dist/src/tasks/execute-start.js'
import {getAction} from '../../host/dist/src/tools/actions.js'
import {grade} from '../engineering/sandbox.mjs'

const [root,mode,dir]=process.argv.slice(2)
if(!root||!['--live','--verify'].includes(mode)) throw Error('Usage: run.mjs DATA_DIR --verify | --live NEW_DIR')
process.umask(0o077)
const cases=JSON.parse(readFileSync(join(root,'cases.json')))
async function test(c,src,signal){
  // Execute original Python assertions in an isolated process, with no test data returned to Pi.
  const wrapper='def solve(_):\n    ns={"__name__":"candidate"}\n    exec('+JSON.stringify(src)+',ns)\n    exec('+JSON.stringify(c.test)+',ns)\n    return True\n'
  return (await grade(wrapper,[[0,true]],signal)).passed
}
for(const c of cases){
  assert.match(c.key,/^(HumanEval|MBPP)-\d+$/)
  assert.ok(await test(c,c.reference),c.key+' reference failed')
  assert.ok(!await test(c,'def '+c.entry+'(*a): return None'),c.key+' negative control')
}
console.log('Controls passed',cases.length)
if(mode==='--live'){
  if(!process.env.DEEPSEEK_API_KEY) throw Error('Missing model credential')
  const out=resolve(dir)
  mkdirSync(out)
  const config={provider:'deepseek',model:'deepseek-flash',maxTurns:6,credentialRef:'DEEPSEEK_API_KEY'}
  process.env.AMP_DESKTOP_LIVE='deepseek'
  process.env.AMP_TASK_MAX_TOKENS='2048'
  const rows=[]
  for(const c of cases){
    const folder=join(out,c.key), ws=join(folder,'workspace')
    mkdirSync(ws,{recursive:true})
    writeFileSync(join(ws,'spec.txt'),c.prompt)
    const db=openDatabase(folder)
    const attempts=[]
    try{
      const {taskId}=createTask(db,ws,randomUUID(),'读取 spec.txt 并提交完整独立的 Python 3.10 文件 solution.py。严格使用题目函数名、签名和语义，自行导入需要的标准库，不读写文件、不联网、不打印。如果校验失败，请重新检查边界条件再提交。')
      const start=Date.now()
      const result=await executeStart(db,ws,getTask(db,ws,taskId),{},'evaluator',true,config,[],{
        inputs:['spec.txt'],target:'solution.py',maxAttempts:2,
        async check(src,signal){
          const passed=await test(c,src,signal)
          attempts.push({hash:createHash('sha256').update(src).digest('hex'),passed})
          writeFileSync(join(folder,'attempt-'+attempts.length+'.py'),src)
          return passed?{passed:true}:{passed:false,diagnostic:'Tests failed. Review the task and try again.'}
        }
      })
      const elapsedMs=Date.now()-start
      const events=db.prepare('SELECT kind,text FROM task_events ORDER BY seq').all()
      const usage=events.filter(e=>e.kind==='model.usage').map(e=>JSON.parse(e.text))
      const requests=events.filter(e=>e.kind==='model.requested').length
      assert.equal(requests,usage.length)
      const action=result.actionId && getAction(db,ws,result.actionId)
      assert.deepEqual(readdirSync(ws),['spec.txt'])
      assert.equal(readFileSync(join(ws,'spec.txt'),'utf8'),c.prompt)
      const passed=Boolean(attempts.at(-1)?.passed && action?.status==='pending' && action.target==='solution.py'
        && createHash('sha256').update(action.proposed.bytes).digest('hex')===attempts.at(-1).hash)
      rows.push({id:c.key,entry:c.entry,checks:c.checks,passed,reason:result.reason,attempts,requests,usage,elapsedMs})
      writeFileSync(join(out,'results.json'),JSON.stringify({model:config.model,seed:42,rows},null,2))
      console.log(c.key,passed,attempts.length,elapsedMs)
    }finally{db.close()}
  }
}
if(mode==='--verify' && dir){
  const rows=JSON.parse(readFileSync(join(dir,'results.json'))).rows
  const sources=JSON.parse(readFileSync(join(dir,'sources.json')))
  assert.deepEqual(rows.map(r=>r.id),cases.map(c=>c.key))
  for(const c of cases){
    const row=rows.find(r=>r.id===c.key)
    const src=sources[c.key]
    assert.equal(createHash('sha256').update(src).digest('hex'),row.attempts[0].hash)
    assert.equal(await test(c,src),row.attempts[0].passed)
  }
  console.log('Replayed',cases.length,'first submissions')
  const probe=[[[2,1000000000],[2,4,6,8]]]
  for(const src of [sources['HumanEval-163']+'\ndef solve(x): return generate_integers(*x)',
    'def solve(x): return [d for d in (0,2,4,6,8) if min(x)<=d<=max(x)]']){
    const start=Date.now()
    console.log('Additional probe',await grade(src,probe),Date.now()-start,'ms')
  }
}
