import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun,cancelTask } from '../src/tasks/resume-service.js'
import { dispatcherForRun } from '../src/tools/dispatcher.js'
import { currentPatch,patchBytes,storePatch } from '../src/tools/patch-store.js'

function setup(t: TestContext) {
  const workspace=mkdtempSync(join(tmpdir(),'amp-patch-'))
  const db=openDatabase(workspace)
  t.after(()=>{db.close();rmSync(workspace,{recursive:true,force:true})})
  const {taskId}=createTask(db,workspace,'a','draft')
  const {runId}=startRun(db,workspace,taskId,'model')
  return dispatcherForRun(db,workspace,runId)
}

await test('17.12a immutable task snapshots, compare-and-swap, restart and cancellation',t=>{
  const ctx=setup(t).context
  const {db,workspace,taskId}=ctx
  const save=(value:string,id:string|null)=>storePatch(ctx,'config.py',Buffer.from('old'),Buffer.from(value),id)
  const a=save('first',null)
  assert.equal(a.version,1)
  assert.throws(()=>save('second',null),/STALE_CANDIDATE/)
  assert.throws(()=>save('first',a.candidateId),/DUPLICATE_CANDIDATE/)
  assert.deepEqual(currentPatch(ctx),a)
  const b=save('second',a.candidateId)
  assert.equal(b.version,2)
  assert.throws(()=>patchBytes(ctx,a.candidateId),/STALE_CANDIDATE/)
  assert.throws(()=>patchBytes({...ctx,workspace:'other'},b.candidateId),/STALE_CANDIDATE/)
  assert.throws(()=>patchBytes({...ctx,taskId:createTask(db,workspace,'b','b').taskId},b.candidateId),/STALE_CANDIDATE/)
  const reopened=openDatabase(workspace)
  try {
    assert.deepEqual(patchBytes({...ctx,db:reopened},b.candidateId),{original:Buffer.from('old'),proposed:Buffer.from('second')})
  } finally { reopened.close() }
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
  cancelTask(db,workspace,taskId)
  assert.equal(currentPatch(ctx),null)
  assert.throws(()=>save('after',null),/RUN_NOT_ACTIVE/)
})
