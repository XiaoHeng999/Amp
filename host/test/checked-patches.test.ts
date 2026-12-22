import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDatabase} from '../src/storage/database.js'
import {createTask} from '../src/tasks/task-service.js'
import {startRun} from '../src/tasks/resume-service.js'
import {createCheckedPatchSet} from '../src/domains/coding/checked-patches.js'
import {approveCodingChangeSet,executeCodingChangeSet} from '../src/domains/coding/coding-change-sets.js'

function fixture(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'checked-patches-'))
  const db=openDatabase(dir)
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  const {taskId}=createTask(db,dir,'joint','update client and server')
  const {runId}=startRun(db,dir,taskId,'model')
  const targets=['client.txt','server.txt']
  const edits=targets.map((target,i)=>{
    const text='port=81'+(i?'\n':'\r\n')
    writeFileSync(join(dir,target),text)
    return {target,baseDigest:createHash('sha256').update(text).digest('hex'),oldText:'81',newText:'82'}
  })
  const check=(files:ReadonlyMap<string,string>)=>[...files.values()].every(text=>text.trim()==='port=82')
  const propose=(batch=edits,rule=check)=>createCheckedPatchSet(db,dir,runId,{targets,check:rule},batch)
  const count=()=>db.prepare('SELECT count(*) n FROM coding_change_sets').get()?.n
  return {dir,db,edits,propose,count}
}

await test('joint rejection then corrected batch needs one approval and preserves line endings',async t=>{
  const {dir,db,edits,propose,count}=fixture(t)
  await assert.rejects(propose(edits.map((e,i)=>i?{...e,newText:'83'}:e)),/JOINT_CHECK_FAILED/)
  assert.equal(count(),0)
  const set=await propose([...edits].reverse())
  assert.equal(count(),1)
  assert.equal(set.status,'proposed')
  assert.throws(()=>executeCodingChangeSet(db,dir,set.id),/NOT_APPROVED/)
  assert.equal(readFileSync(join(dir,'client.txt'),'utf8'),'port=81\r\n')
  approveCodingChangeSet(db,dir,set.id,'owner')
  const done=executeCodingChangeSet(db,dir,set.id)
  assert.equal(done.status,'completed')
  assert.deepEqual(done.files.map(f=>f.actual?.bytes?.toString()),['port=82\r\n','port=82\n'])
})
await test('missing, repeated, unauthorized and stale edits create no pending set',async t=>{
  const {edits,propose,count}=fixture(t)
  for(const batch of [edits.slice(1),edits.map(e=>({...e,target:'client.txt'})),
    edits.map((e,i)=>i?{...e,target:'outside.txt'}:e)]) await assert.rejects(propose(batch),/INVALID_PATCH_TARGETS/)
  await assert.rejects(propose(edits.map((e,i)=>i?{...e,baseDigest:'old'}:e)),/STALE_PATCH_BASE/)
  assert.equal(count(),0)
})
await test('change during joint check rolls back all proposal rows and preserves external edits',async t=>{
  const {dir,db,propose,count}=fixture(t)
  await assert.rejects(propose(undefined,()=>{
    writeFileSync(join(dir,'server.txt'),'external')
    return true
  }),/STALE_PATCH_BASE/)
  assert.equal(count(),0)
  assert.equal(db.prepare('SELECT count(*) n FROM coding_change_files').get()?.n,0)
  assert.equal(readFileSync(join(dir,'client.txt'),'utf8'),'port=81\r\n')
  assert.equal(readFileSync(join(dir,'server.txt'),'utf8'),'external')
})
