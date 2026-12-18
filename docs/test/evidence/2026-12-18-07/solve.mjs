// Only the original task prompt and signature are placed in each temporary workspace.
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {openDatabase} from '../../../../host/dist/src/storage/database.js'
import {createTask,getTask} from '../../../../host/dist/src/tasks/task-service.js'
import {executeStart} from '../../../../host/dist/src/tasks/execute-start.js'
import {getAction} from '../../../../host/dist/src/tools/actions.js'

const [root,mode,dir]=process.argv.slice(2)
if(!root||!['--live','--verify'].includes(mode)) throw Error('Usage: run.mjs DATA_DIR --verify | --live NEW_DIR')
process.umask(0o077)
const cases=JSON.parse(readFileSync(join(root,'cases.json')))
async function test(c,src){
 try{
  const {before,after}=JSON.parse(src)
  return typeof before==='string' && before.trim().length>0 && c.snippet.split(before).length===2 && typeof after==='string' && after!==before && after.length<4096
 }catch{return false}
}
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
      const {taskId}=createTask(db,ws,randomUUID(),'阅读 spec.txt 的真实 issue 和原始源码片段，修复问题并保持其他行为。提交 edit.json，仅含 before 和 after 两个字符串字段，表示一次精确替换，before 必须逐字符复制片段中唯一的一段原文，保留缩进。使用最小改动，正确转义 JSON。')
      const start=Date.now()
      const result=await executeStart(db,ws,getTask(db,ws,taskId),{},'evaluator',true,config,[],{
        inputs:['spec.txt'],target:'edit.json',maxAttempts:2,
        async check(src,signal){
          const passed=await test(c,src,signal)
          attempts.push({hash:createHash('sha256').update(src).digest('hex'),passed})
          writeFileSync(join(folder,'attempt-'+attempts.length+'.json'),src)
          return passed?{passed:true}:{passed:false,diagnostic:'Invalid JSON edit or nonunique original text.'}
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
      const passed=Boolean(attempts.at(-1)?.passed && action?.status==='pending' && action.target==='edit.json'
        && createHash('sha256').update(action.proposed.bytes).digest('hex')===attempts.at(-1).hash)
      rows.push({id:c.key,entry:c.entry,checks:c.checks,passed,reason:result.reason,attempts,requests,usage,elapsedMs})
      writeFileSync(join(out,'results.json'),JSON.stringify({model:config.model,guided:true,rows},null,2))
      console.log(c.key,passed,attempts.length,elapsedMs)
    }finally{db.close()}
  }
}
