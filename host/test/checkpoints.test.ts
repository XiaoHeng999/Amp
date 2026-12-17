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

import {chains,reverseDiff} from '../src/restore/preview.js'
import {writeConversation} from '../src/conversations/commands.js'
import {readFileSync} from 'node:fs'

await test('15.G02 reverse diff merges contiguous same-turn writes, splits manual edits, leaves disk untouched',t=>{
  const {db,dir,task,write}=setup(t)
  const c=writeConversation(db,dir,{command:'conversation.create',version:1,title:'project',requestId:'c'})
  assert.ok(c.kind==='created')
  const r=writeConversation(db,dir,{version:1,command:'turn.submit',intent:'chat',requestId:'q',parts:[{kind:'text',text:'deliver'}],
    branchId:c.conversation.branchId,conversationId:c.conversation.id,revision:0,expectedHead:null})
  assert.ok(r.kind==='accepted')
  db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(dir,c.conversation.id,r.accepted.turnId,task)
  const path=join(dir,'a.txt')
  writeFileSync(path,'v1')
  write('v2')
  write('v3')
  const group=chains(db,dir)[0]
  assert.ok(group)
  assert.equal(group.steps,2)
  assert.match(reverseDiff(db,group).diff,/-v3\n\+v1/)
  assert.equal(readFileSync(path,'utf8'),'v3')
  writeFileSync(path,'manual')
  write('v4')
  assert.equal(chains(db,dir).length,2)
})
