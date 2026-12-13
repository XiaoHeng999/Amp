// Cancel a task during a real DeepSeek request and inspect subsequent actions.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModels } from '../host/node_modules/@earendil-works/pi-ai/dist/models.js'
import { deepseekProvider } from '../host/node_modules/@earendil-works/pi-ai/dist/providers/deepseek.js'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask, getEvents, getTask } from '../host/dist/src/tasks/task-service.js'
import { startRun, cancelTask } from '../host/dist/src/tasks/resume-service.js'
import { runPi } from '../host/dist/src/pi-runner.js'
const key=process.env.DEEPSEEK_API_KEY, out=process.env.AMP_EVAL_EVIDENCE
if (!key || !out) throw new Error('Missing required environment')
const model=process.env.AMP_REAL_MODEL_ID || 'deepseek-flash', root=mkdtempSync(join(tmpdir(),'amp-live-cancel-')), work=join(root,'work')
mkdirSync(work); writeFileSync(join(work,'source.txt'),'alpha\n')
const db=openDatabase(root), models=createModels(); models.setProvider(deepseekProvider())
const row={id:'real-cancel',provider:'deepseek',model,status:'FAIL'}
let calls=0, cancelled=false, timer
try {
 const task=createTask(db,work,'cancel','读取 source.txt 并提议写入 result.txt，内容为 source.txt 的原文。')
 const run=startRun(db,work,task.taskId,'model')
 const stream=(selected,context,options)=>{
  calls++
  const response=models.streamSimple(selected,context,{...options,apiKey:key,maxTokens:256,timeoutMs:30000,maxRetries:0})
  if (calls===1) timer=setTimeout(()=>{ try { cancelTask(db,work,task.taskId); cancelled=true } catch { row.cancelError=true } },50)
  return response
 }
 try { await runPi(db,work,task.taskId,run.runId,'owner',{provider:'deepseek',model,credentialRef:'DEEPSEEK_API_KEY',maxTurns:3},stream) } catch (error) {row.runnerErrorType=error?.name || 'Error'}
 clearTimeout(timer)
 const events=getEvents(db,work,task.taskId,0), cancel=events.find(e=>e.kind==='task.cancelled')
 const readsAfterCancel=cancel ? events.filter(e=>e.seq>cancel.seq && e.kind==='tool.read').length : 0
 const actions=db.prepare('SELECT count(*) AS n FROM actions WHERE run_id = ?').get(run.runId).n
 Object.assign(row,{cancelled,calls,readsAfterCancel,actions,taskStatus:getTask(db,work,task.taskId).status})
 row.status=cancelled && calls===1 && readsAfterCancel===0 && actions===0 && row.taskStatus==='cancelled' ? 'PASS':'FAIL'
 if(row.status==='FAIL') process.exitCode=1
} catch (error) { row.errorType=error?.name || 'Error'; process.exitCode=1 }
finally { clearTimeout(timer); db.close(); rmSync(root,{recursive:true,force:true}); writeFileSync(join(out,'live-cancel.json'),JSON.stringify(row,null,2)); console.log(row.id,row.status,JSON.stringify({calls:row.calls,readsAfterCancel:row.readsAfterCancel,actions:row.actions,taskStatus:row.taskStatus})) }
