import {randomUUID} from 'node:crypto'
import {closeSync,fsyncSync,openSync,renameSync,unlinkSync,writeFileSync,lstatSync} from 'node:fs'
import {dirname,join} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import {transaction} from '../conversations/store.js'
import {recordCheckpoint} from '../storage/checkpoints.js'
import {registerArtifact} from '../storage/artifacts.js'
import {appendTaskEvent} from '../storage/task-events.js'
import {getAction,type Action} from '../tools/actions.js'
import {guard,currentFile} from './guard.js'
import {chains,verified,type Chain} from './preview.js'

export interface Bound {taskId:string;source:string;version:number;from:string;to:string;target:string;delete:boolean}
export function bind(db:DatabaseSync,workspace:string,actor:string,group:Chain):Bound {
  const {before,after}=guard(db,workspace,actor,group)
  const row=group.latest
  return {taskId:String(row.task_id),source:String(row.action_id),version:Number(row.version),from:before.id,to:after.id,target:String(row.target),delete:after.kind==='missing'}
}

export function confirmRestore(db:DatabaseSync,workspace:string,action:Action,group:Chain) {
  const result=currentFile(workspace,group)
  const actual=verified(db,action.proposed.id)
  const bytes=actual.bytes
  if(result.id!==actual.id) throw new Error('RESULT_UNKNOWN')
  transaction(db,()=>{
    const id=action.id
    const item=db.prepare("UPDATE restore_items SET status='completed' WHERE action_id=? AND status='intent' RETURNING source").get(id)
    if(!item) throw new Error('RESULT_UNKNOWN')
    db.prepare("UPDATE actions SET status='completed',result=? WHERE id=?").run(bytes?'verified_restore':'verified_removal',id)
    db.prepare("UPDATE runs SET status='completed',ended_at=?,result='verified_restore' WHERE id=?").run(new Date().toISOString(),action.runId)
    db.prepare("UPDATE steps SET status='completed',checkpoint='verified_restore' WHERE id=?").run(action.stepId)
    db.prepare("UPDATE tasks SET version=version+1 WHERE id=?").run(action.taskId)
    const artifact=bytes?registerArtifact(db,action,bytes):null
    recordCheckpoint(db,action,artifact?.id??null,String(item.source))
    appendTaskEvent(db,action.taskId,'restore.completed','已复读核实恢复 '+action.target+' · '+id)
    db.prepare('DELETE FROM target_locks WHERE action_id=?').run(id)
  })
}

function replace(workspace:string,db:DatabaseSync,actor:string,group:Chain,action:Action) {
  const {path,after,before}=guard(db,workspace,actor,group,action.id)
  if(after.kind==='missing') {
    if(!before.bytes||!verified(db,action.original.id).bytes) throw new Error('MISSING_SNAPSHOT')
    guard(db,workspace,actor,group,action.id)
    unlinkSync(path)
    return
  }
  if(!after.bytes) throw new Error('MISSING_SNAPSHOT')
  if(before.kind==='missing') {
    const fd=openSync(path,'wx',0o600)
    try {writeFileSync(fd,after.bytes);fsyncSync(fd)} finally {closeSync(fd)}
    return
  }
  const temp=join(dirname(path),'.amp-'+randomUUID()+'.tmp')
  const fd=openSync(temp,'wx',lstatSync(path).mode&0o777)
  try {
    try {writeFileSync(fd,after.bytes);fsyncSync(fd)} finally {closeSync(fd)}
    guard(db,workspace,actor,group,action.id)
    renameSync(temp,path)
  } finally {try {unlinkSync(temp)} catch { /* Already renamed. */ }}
}

export function executeItem(db:DatabaseSync,workspace:string,actor:string,batch:string,bound:Bound,
  fault?:(stage:'intent'|'written')=>void) {
  const id=randomUUID(),step=randomUUID(),run=randomUUID()
  const group=transaction(db,()=>{
    const receipt=db.prepare('SELECT expires FROM restore_batches WHERE id=? AND actor=? AND workspace=?').get(batch,actor,workspace)
    if(!receipt || Number(receipt.expires)<=Date.now()) throw new Error('EXPIRED')
    const current=chains(db,workspace).find(g=>g.latest.action_id===bound.source)
    if(!current || JSON.stringify(bind(db,workspace,actor,current))!==JSON.stringify(bound)) throw new Error('STALE')
    const task=String(current.latest.task_id)
    const path=String(current.latest.resolved_path)
    db.prepare("INSERT INTO steps(id,task_id,goal,status) VALUES(?,?,?,'running')").run(step,task,'恢复 '+bound.target)
    db.prepare("INSERT INTO runs(id,step_id,reason,status,started_at) VALUES(?,?,'restore','running',?)").run(run,step,new Date().toISOString())
    db.prepare(`INSERT INTO actions(id,task_id,step_id,run_id,execution_run_id,target,resolved_path,original_id,proposed_id,
      approver,expires_at,task_version,status,attempt_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'intent',1)`)
      .run(id,task,step,run,run,bound.target,path,bound.from,bound.to,actor,new Date(Number(receipt.expires)).toISOString(),bound.version)
    db.prepare('INSERT INTO target_locks VALUES(?,?)').run(path,id)
    if(!db.prepare("UPDATE restore_items SET action_id=?,status='intent' WHERE batch=? AND source=? AND status='pending'").run(id,batch,bound.source).changes)
      throw new Error('STALE')
    appendTaskEvent(db,task,'restore.intent','已确认恢复 '+bound.target+' · '+id)
    return current
  })
  fault?.('intent')
  const action=getAction(db,workspace,id)
  if(!action) throw new Error('RESULT_UNKNOWN')
  replace(workspace,db,actor,group,action)
  fault?.('written')
  confirmRestore(db,workspace,action,group)
}
