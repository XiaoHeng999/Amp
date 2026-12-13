// One real DeepSeek request verifies the Host's model-turn limit.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModels } from '../host/node_modules/@earendil-works/pi-ai/dist/models.js'
import { deepseekProvider } from '../host/node_modules/@earendil-works/pi-ai/dist/providers/deepseek.js'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask } from '../host/dist/src/tasks/task-service.js'
import { startRun, getTaskRuns } from '../host/dist/src/tasks/resume-service.js'
import { runPi } from '../host/dist/src/pi-runner.js'
const key=process.env.DEEPSEEK_API_KEY, out=process.env.AMP_EVAL_EVIDENCE
if (!key || !out) throw new Error('Missing required environment')
const model=process.env.AMP_REAL_MODEL_ID || 'deepseek-flash'
const root=mkdtempSync(join(tmpdir(),'amp-live-budget-')), work=join(root,'work')
mkdirSync(work); writeFileSync(join(work,'source.txt'),'alpha\n')
const db=openDatabase(root), models=createModels(); models.setProvider(deepseekProvider())
let calls=0
const row={id:'real-turn-budget',provider:'deepseek',model,status:'FAIL'}
try {
 const task=createTask(db,work,'budget','读取 source.txt 并提议写入 result.txt，内容为 source.txt 的原文。')
 const run=startRun(db,work,task.taskId,'model')
 const stream=(selected,context,options)=>{calls++;return models.streamSimple(selected,context,{...options,apiKey:key,maxTokens:256,timeoutMs:30000,maxRetries:0})}
 const result=await runPi(db,work,task.taskId,run.runId,'owner',{provider:'deepseek',model,credentialRef:'DEEPSEEK_API_KEY',maxTurns:1},stream)
 const usage=getTaskRuns(db,work,task.taskId)[0]
 Object.assign(row,{calls,result,stopReason:usage.stopReason,inputTokens:usage.inputTokens,outputTokens:usage.outputTokens,actionCount:db.prepare('SELECT count(*) AS n FROM actions WHERE run_id = ?').get(run.runId).n})
 assert.equal(calls,1); assert.equal(result.status,'failed'); assert.equal(result.reason,'budget_exhausted'); assert.equal(row.actionCount,0)
 row.status='PASS'
} catch (error) { row.errorType=error?.name || 'Error'; process.exitCode=1 }
finally { db.close(); rmSync(root,{recursive:true,force:true}); writeFileSync(join(out,'live-budget.json'),JSON.stringify(row,null,2)); console.log(row.id,row.status,row.stopReason || '') }
