import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openDatabase} from '../src/storage/database.js'
import {checkpoints} from '../src/storage/checkpoints.js'
import {createTask} from '../src/tasks/task-service.js'
import {startRun} from '../src/tasks/resume-service.js'
import {approveAction,proposeAction,rejectAction} from '../src/tools/actions.js'
import {recoverActions} from '../src/tools/recover-actions.js'

function setup(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'amp-checkpoint-'))
  const db=openDatabase(dir)
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  const task=createTask(db,dir,'task','deliver').taskId
  function propose(text:string,path='a.txt',id=task) {
    const run=startRun(db,dir,id,'test')
    return proposeAction(db,dir,run.runId,path,Buffer.from(text),'alice',new Date(Date.now()+60000).toISOString())
  }
  function write(text:string,path='a.txt',id=task) {
    return approveAction(db,dir,propose(text,path,id).id,'alice')
  }
  return {db,dir,task,propose,write}
}
await test('15.G01 only verified actions create exactly one checkpoint including recovery',t=>{
  const {dir,db,propose}=setup(t)
  writeFileSync(join(dir,'a.txt'),'v0')
  const a=propose('v1')
  assert.deepEqual(checkpoints(db,dir),[])
  assert.throws(()=>approveAction(db,dir,a.id,'alice',()=>{throw new Error('exit')}))
  recoverActions(db)
  recoverActions(db)
  approveAction(db,dir,a.id,'alice')
  rejectAction(db,dir,propose('no').id,'alice')
  const rows=checkpoints(db,dir)
  assert.equal(rows.length,1)
  assert.equal(rows[0]?.original_id,a.original.id)
  assert.equal(rows[0]?.proposed_id,a.proposed.id)
  assert.ok(rows[0]?.identity)
  assert.deepEqual(checkpoints(db,'other'),[])
})
