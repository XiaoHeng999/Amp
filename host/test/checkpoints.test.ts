import {deliveries} from '../src/conversations/branches.js'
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

import {guard} from '../src/restore/guard.js'
import {renameSync,symlinkSync} from 'node:fs'
await test('15.G03 refuse foreign actors, changed bytes, path aliases, locks and equal-byte replacements',t=>{
  const {db,dir,write}=setup(t)
  const path=join(dir,'a.txt')
  writeFileSync(path,'v1')
  const a=write('v2')
  const group=chains(db,dir)[0]
  assert.ok(group)
  const check=()=>guard(db,dir,'alice',group)
  assert.equal(check().after.bytes?.toString(),'v1')
  assert.throws(()=>guard(db,dir,'bob',group),/FORBIDDEN/)
  db.prepare('INSERT INTO target_locks VALUES(?,?)').run(path,a.id)
  assert.throws(check,/TARGET_BUSY/)
  db.exec('DELETE FROM target_locks')
  writeFileSync(path,'manual')
  assert.throws(check,/FILE_CHANGED/)
  renameSync(path,path+'.old')
  writeFileSync(path,'v2')
  assert.throws(check,/FILE_CHANGED/)
  if(process.platform!=='win32') {
    rmSync(path)
    symlinkSync(path+'.old',path)
    assert.throws(check,/INVALID_TARGET/)
  }
  assert.equal(readFileSync(path+'.old','utf8'),'manual')
})

import {applyRestore,preview} from '../src/restore/batch.js'
import {artifactBytes,listArtifacts} from '../src/storage/artifacts.js'
await test('15.G04 restore appends V3, redo V4, receipt is immutable and single-use',t=>{
  const {db,dir,task,write}=setup(t)
  write('v1')
  const v2=write('v2')
  const ticket=preview(db,dir,'alice',task)
  const apply=()=>applyRestore(db,dir,'alice',ticket.id,[v2.id])
  assert.throws(()=>applyRestore(db,dir,'bob',ticket.id,[v2.id]),/REQUEST_CONFLICT/)
  assert.equal(apply()[0]?.status,'completed')
  assert.equal(apply()[0]?.status,'completed')
  assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'v1')
  const again=preview(db,dir,'alice',task)
  const latest=again.items[0]
  assert.ok(latest)
  applyRestore(db,dir,'alice',again.id,[latest.source])
  assert.deepEqual(listArtifacts(db,task).map(a=>artifactBytes(db,a).toString()),['v2','v1','v2','v1'])
  assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'v2')
})

import {existsSync} from 'node:fs'
await test('15.G05 distinguish missing and empty, require deletion confirmation and allow recreation',t=>{
  const {dir,task,write,db}=setup(t)
  const path=join(dir,'a.txt')
  const c=writeConversation(db,dir,{command:'conversation.create',version:1,title:'project',requestId:'c'})
  assert.ok(c.kind==='created')
  const r=writeConversation(db,dir,{version:1,command:'turn.submit',intent:'chat',requestId:'q',parts:[{kind:'text',text:'deliver'}],
    branchId:c.conversation.branchId,conversationId:c.conversation.id,revision:0,expectedHead:null})
  assert.ok(r.kind==='accepted')
  db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(dir,c.conversation.id,r.accepted.turnId,task)
  const created=write('')
  db.prepare('INSERT INTO branch_baselines VALUES(?,1,1)').run(c.conversation.branchId)
  const history=()=>deliveries(db,c.conversation,dir)[0]
  const ticket=preview(db,dir,'alice',task)
  assert.equal(ticket.items[0]?.before,0)
  assert.equal(ticket.items[0]?.after,null)
  assert.throws(()=>applyRestore(db,dir,'alice',ticket.id,[created.id]),/REQUEST_CONFLICT/)
  assert.ok(existsSync(path))
  assert.equal(applyRestore(db,dir,'alice',ticket.id,[created.id],[created.id])[0]?.status,'completed')
  assert.ok(!existsSync(path))
  assert.equal(history()?.previous,1)
  assert.equal(history()?.version,0)
  const redo=preview(db,dir,'alice',task)
  const item=redo.items[0]
  assert.ok(item)
  assert.equal(item.before,null)
  assert.equal(item.after,0)
  applyRestore(db,dir,'alice',redo.id,[item.source])
  assert.equal(history()?.version,2)
  assert.equal(readFileSync(path).length,0)
  const filled=write('content')
  applyRestore(db,dir,'alice',preview(db,dir,'alice',task).id,[filled.id])
  assert.equal(readFileSync(path).length,0)
})

await test('15.G06 per-file receipts, one locked and one unselected cannot undo the other outcome',t=>{
  const {dir,db,task,write}=setup(t)
  const files=['a.txt','b.txt','c.txt']
  for(const path of files) {writeFileSync(join(dir,path),'old');write('new',path)}
  const ticket=preview(db,dir,'alice',task)
  const [a,b]=ticket.items.slice().reverse()
  assert.ok(a&&b)
  db.prepare('INSERT INTO target_locks VALUES(?,?)').run(join(dir,b.target),b.source)
  const apply=()=>applyRestore(db,dir,'alice',ticket.id,[a.source,b.source])
  assert.deepEqual(apply().map(i=>i.status),['completed','TARGET_BUSY'])
  db.prepare('DELETE FROM target_locks').run()
  assert.equal(apply()[1]?.status,'TARGET_BUSY')
  assert.deepEqual(files.map(p=>readFileSync(join(dir,p),'utf8')),['old','new','new'])
  assert.equal(checkpoints(db,dir).length,4)
})

import {spawnSync} from 'node:child_process'
import {results} from '../src/restore/batch.js'
for(const stage of ['intent','written']) {
  await test('15.G07 kill during restore after '+stage+' never replays a file write',t=>{
    const {dir,task,db,write}=setup(t)
    write('old')
    write('new')
    const child=spawnSync(process.execPath,['--input-type=module','-e',`
      import {openDatabase} from '${new URL('../src/storage/database.js',import.meta.url).href}'
      import {applyRestore,preview} from '${new URL('../src/restore/batch.js',import.meta.url).href}'
      const dir=${JSON.stringify(dir)},db=openDatabase(dir)
      const p=preview(db,dir,'alice','${task}')
      applyRestore(db,dir,'alice',p.id,[p.items[0].source],[],at=>{
        if(at==='${stage}') process.kill(process.pid,'SIGKILL')
      })
    `],{timeout:10000})
    assert.ok(child.signal==='SIGKILL'||(process.platform==='win32'&&child.status!==0))
    const batch=String(db.prepare('SELECT id FROM restore_batches').get()?.id)
    const before=readFileSync(join(dir,'a.txt'),'utf8')
    recoverActions(db)
    recoverActions(db)
    assert.equal(before,stage==='intent'?'new':'old')
    assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),before)
    assert.equal(results(db,dir,'alice',batch)[0]?.status,stage==='intent'?'verify':'completed')
    assert.equal(db.prepare('SELECT attempt_count FROM actions ORDER BY rowid DESC LIMIT 1').get()?.attempt_count,1)
    assert.equal(checkpoints(db,dir).length,stage==='intent'?2:3)
    assert.equal(db.prepare('SELECT count(*) n FROM target_locks').get()?.n,0)
  })
}

import {createReleaseBackup,restoreReleaseBackup} from '../src/storage/release-backup.js'
await test('15.G07 backup verifies chain and a missing snapshot disables restoration',async t=>{
  const {dir,db,task,write}=setup(t)
  write('v1')
  const a=write('v2')
  applyRestore(db,dir,'alice',preview(db,dir,'alice',task).id,[a.id])
  const backup=join(dir,'backup')
  await createReleaseBackup(db,backup)
  const copy=await restoreReleaseBackup(backup,join(dir,'copy'))
  try {
    assert.equal(checkpoints(copy,dir).length,3)
    assert.equal(checkpoints(copy,dir)[0]?.restored_from,a.id)
    copy.exec('PRAGMA foreign_keys=OFF')
    copy.prepare('DELETE FROM snapshots WHERE id=?').run(a.proposed.id)
    assert.equal(preview(copy,dir,'alice',task).items[0]?.reason,'MISSING_SNAPSHOT')
  } finally {copy.close()}
  const damaged=openDatabase(backup)
  damaged.prepare('UPDATE file_checkpoints SET restored_from=NULL').run()
  damaged.close()
  await assert.rejects(restoreReleaseBackup(backup,join(dir,'invalid')),/RESTORE_CHECKPOINT_MISMATCH/)
})
