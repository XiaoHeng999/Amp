import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trainingRate } from '../src/tools/patch-policy.js'

const original='batch_size = 32\nlearning_rate = 0.01\n'
const correct=original.replace('0.01','0.001')
const evaluate=(a:string,b:string)=>trainingRate.evaluate(Buffer.from(a),Buffer.from(b))

await test('17.14a accept only the rate token and preserve unrelated bytes',()=>{
  assert.equal(evaluate(original,correct).passed,true)
  for(const bad of [original,correct.replace('32','64'),correct.trim(),correct+'print(1)\n',correct.replace('0.001','0.0010')]) {
    assert.equal(evaluate(original,bad).passed,false)
  }
  const mixed='\uFEFFlearning_rate=0.1 # rate\r\nbatch_size=8\neval_learning_rate=0.1'
  assert.equal(evaluate(mixed,mixed.replace('0.1','0.001')).passed,true)
  assert.equal(evaluate(mixed,mixed.replaceAll('0.1','0.001')).passed,false)
})

await test('17.14a reject unsupported sources without evaluating expressions',()=>{
  for (const source of ['',original+'learning_rate=0.2',original+'print(1)','learning_rate=1','batch_size=32']) {
    assert.throws(()=>evaluate(source,correct),/CHECK_UNAVAILABLE/)
  }
})

import { parseSteps } from '../src/conversations/plans.js'
await test('17.14a only the declared Host check and target can opt in',()=>{
  const plan={target:trainingRate.target,goal:'check',after:0,patchDraft:true,checkId:trainingRate.id}
  assert.deepEqual(parseSteps([plan]),[plan])
  for(const override of [{checkId:'shell'},{target:'other.py'},{patchDraft:false}]) {
    assert.throws(()=>parseSteps([{...plan,...override}]),/INVALID_PLAN/)
  }
})

import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun,cancelTask } from '../src/tasks/resume-service.js'
import { dispatcherForRun } from '../src/tools/dispatcher.js'
import { storePatch } from '../src/tools/patch-store.js'
import { checkDraft,currentCheck } from '../src/tools/patch-check.js'

function sample(t:import('node:test').TestContext) {
  const workspace=mkdtempSync(join(tmpdir(),'amp-check-'))
  const db=openDatabase(workspace)
  t.after(()=>{db.close();rmSync(workspace,{recursive:true,force:true})})
  const {taskId}=createTask(db,workspace,'a','check')
  const {runId}=startRun(db,workspace,taskId,'model')
  const ctx=dispatcherForRun(db,workspace,runId).context
  ctx.currentPermissions=()=>new Set(['workspace.read','workspace.check'])
  const save=(text:string,prior:string|null=null)=>storePatch(ctx,trainingRate.target,Buffer.from(original),Buffer.from(text),prior,true)
  return {ctx,save,workspace,db,taskId}
}

await test('17.14b evidence follows the exact draft and rule across restart and cancellation',t=>{
  const {ctx,save,db,workspace,taskId}=sample(t)
  const a=save(correct.replace('32','64'))
  assert.equal(checkDraft(ctx,a).passed,false)
  assert.throws(()=>checkDraft(ctx,a),/REPEATED_FAILED_PROPOSAL/)
  const b=save(correct,a.candidateId)
  assert.equal(currentCheck(ctx),null)
  assert.throws(()=>checkDraft(ctx,a),/STALE_CANDIDATE/)
  const result=checkDraft(ctx,b)
  assert.equal(result.attempt,2)
  assert.equal(result.passed,true)
  const again=openDatabase(workspace)
  try { assert.deepEqual(currentCheck({...ctx,db:again}),result) } finally {again.close()}
  assert.equal(currentCheck({...ctx,workspace:'other'}),null)
  db.prepare('UPDATE patch_checks SET check_version=0').run()
  assert.equal(currentCheck(ctx),null)
  cancelTask(db,workspace,taskId)
  assert.equal(currentCheck(ctx),null)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
})

await test('17.14b cancelled or revoked checks cannot persist evidence, third attempt denied',t=>{
  const {ctx,save}=sample(t)
  const a=save(correct.replace('32','64'))
  assert.throws(()=>checkDraft(ctx,a,AbortSignal.abort()),/RUN_NOT_ACTIVE/)
  assert.throws(()=>checkDraft({...ctx,currentPermissions:()=>new Set()},a),/TOOL_FORBIDDEN/)
  assert.equal(currentCheck(ctx),null)
  checkDraft(ctx,a)
  const b=save(correct.replace('32','128'),a.candidateId)
  checkDraft(ctx,b)
  const c=save(correct,b.candidateId)
  assert.throws(()=>checkDraft(ctx,c),/CHECK_ATTEMPTS_EXHAUSTED/)
})

await test('17.14e damaged snapshot cannot display a passing receipt',t=>{
  const {ctx,save,db}=sample(t)
  const draft=save(correct)
  assert.ok(checkDraft(ctx,draft).passed)
  db.prepare('UPDATE snapshots SET content=? WHERE id=(SELECT proposed_id FROM patch_candidates WHERE id=?)')
    .run(Buffer.from('broken'),draft.candidateId)
  assert.equal(currentCheck(ctx),null)
})
