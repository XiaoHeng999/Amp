import { previewPatch } from '../src/tools/patch-preview.js'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun,cancelTask,failRun } from '../src/tasks/resume-service.js'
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
  let ctx=setup(t).context
  const {db,workspace,taskId}=ctx
  const save=(value:string,id:string|null)=>storePatch(ctx,'config.py',Buffer.from('old'),Buffer.from(value),id)
  const a=save('first',null)
  assert.equal(a.version,1)
  assert.throws(()=>save('second',a.candidateId),/RUN_NOT_ACTIVE/)
  assert.throws(()=>startRun(db,workspace,taskId,'revise','wrong'),/TASK_NOT_READY/)
  const revision=startRun(db,workspace,taskId,'revise',a.candidateId)
  ctx=dispatcherForRun(db,workspace,revision.runId).context
  assert.throws(()=>save('second',null),/STALE_CANDIDATE/)
  assert.throws(()=>save('first',a.candidateId),/DUPLICATE_CANDIDATE/)
  assert.deepEqual(currentPatch(ctx),a)
  const b=save('second',a.candidateId)
  assert.equal(b.version,2)
  assert.throws(()=>previewPatch(ctx,b.candidateId,1),/STALE_CANDIDATE/)
  assert.throws(()=>previewPatch(ctx,a.candidateId,1),/STALE_CANDIDATE/)
  assert.throws(()=>previewPatch({...ctx,workspace:"other"},b.candidateId,2),/STALE_CANDIDATE/)
  assert.throws(()=>previewPatch({...ctx,taskId:"other"},b.candidateId,2),/STALE_CANDIDATE/)
  assert.match(previewPatch(ctx,b.candidateId,2).diff,/\+second/)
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

import { writeFileSync,linkSync,unlinkSync } from 'node:fs'
import { readSource } from '../src/conversations/project.js'
import { rememberPatchBase,verifyPatchBase } from '../src/tools/patch-base.js'

await test('17.12b require an observed digest and recheck exact source bytes, permissions and cancellation',async t=>{
  const dispatcher=setup(t)
  const {db,workspace,runId}=dispatcher.context
  const path='config.py'
  const file=join(workspace,path)
  const original=Buffer.from('\uFEFF配置\r\nlast')
  writeFileSync(file,original)
  const {digest}=await readSource(workspace,path)
  const verify=(signal?:AbortSignal)=>verifyPatchBase(dispatcher,path,digest,signal)
  await assert.rejects(verify(),/PATCH_READ_REQUIRED/)
  rememberPatchBase(dispatcher,path,digest)
  await assert.rejects(verifyPatchBase(dispatcherForRun(db,workspace,runId),path,digest),/PATCH_READ_REQUIRED/)
  await assert.rejects(verifyPatchBase(dispatcher,path,'0'.repeat(64)),/STALE_PATCH_BASE/)
  assert.deepEqual(await verify(),original)
  writeFileSync(file,original.toString().slice(1))
  await assert.rejects(verify(),/STALE_PATCH_BASE/)
  writeFileSync(file,original)
  await assert.rejects(verify(),/PATCH_READ_REQUIRED/)
  rememberPatchBase(dispatcher,path,digest)
  const link=join(workspace,'link')
  linkSync(file,link)
  await assert.rejects(verify(),/PATCH_SOURCE_UNAVAILABLE/)
  unlinkSync(link)
  rememberPatchBase(dispatcher,path,digest)
  const cancel=new AbortController()
  const pending=verify(cancel.signal)
  cancel.abort()
  await assert.rejects(pending,/RUN_NOT_ACTIVE/)
  const late=verify()
  dispatcher.context.currentPermissions=()=>new Set(['workspace.read'])
  await assert.rejects(late,/TOOL_FORBIDDEN/)
})

import { replaceUnique } from '../src/tools/patch-edit.js'

await test('17.12c replace the one literal span without changing adjacent bytes',()=>{
  const input=Buffer.from('\uFEFF批量 = 32\r\nrate = 0.01\r\n尾🌳')
  const result=replaceUnique(input,'rate = 0.01','rate = 0.001')
  assert.deepEqual(result,Buffer.from('\uFEFF批量 = 32\r\nrate = 0.001\r\n尾🌳'))
  assert.deepEqual(input,Buffer.from('\uFEFF批量 = 32\r\nrate = 0.01\r\n尾🌳'))
  assert.equal(replaceUnique(Buffer.from('a.*\nb\n'),'a.*\n','$&\n').toString(),'$&\nb\n')
  assert.equal(replaceUnique(Buffer.from('only'),'only','').length,0)
  assert.equal(replaceUnique(Buffer.alloc(32768,97),'a'.repeat(32768),'b'.repeat(32768)).length,32768)
})

await test('17.12c ambiguous, invalid and oversized edits fail closed',()=>{
  const edit=(oldText:string,newText:string)=>replaceUnique(Buffer.from('aaa\nvalue\nvalue\n'),oldText,newText)
  assert.throws(()=>edit('aa','b'),/PATCH_AMBIGUOUS/)
  assert.throws(()=>edit('value','b'),/PATCH_AMBIGUOUS/)
  assert.throws(()=>edit('zzz','b'),/PATCH_NOT_FOUND/)
  assert.throws(()=>edit('aaa','aaa'),/PATCH_NO_CHANGE/)
  for (const invalid of ['\0','\ud800']) assert.throws(()=>edit('aaa',invalid),/INVALID_PATCH_TEXT/)
  assert.throws(()=>edit('','add'),/INVALID_PATCH_TEXT/)
  assert.throws(()=>edit('aaa','甲'.repeat(11000)),/PATCH_TOO_LARGE/)
})

await test('17.12g failed revision restores the previous pause and allows a fresh attempt',t=>{
  const ctx=setup(t).context
  const {db,workspace,taskId}=ctx
  const original=Buffer.from('before')
  const saved=storePatch(ctx,'config.py',original,Buffer.from('first'),null)
  const revise=()=>startRun(db,workspace,taskId,'user_start',saved.candidateId)
  const attempt=revise()
  failRun(db,workspace,attempt.runId,'MODEL_ERROR')
  assert.equal(db.prepare('SELECT status FROM runs WHERE id=?').get(attempt.runId)?.status,'failed')
  assert.deepEqual(currentPatch(ctx),saved)
  const next=dispatcherForRun(db,workspace,revise().runId)
  assert.equal(storePatch(next.context,'config.py',original,Buffer.from('second'),saved.candidateId).version,2)
})
