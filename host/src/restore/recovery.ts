import type {DatabaseSync} from 'node:sqlite'
import {transaction} from '../conversations/store.js'
import {appendTaskEvent} from '../storage/task-events.js'
import {getAction} from '../tools/actions.js'
import {chains,verified} from './preview.js'
import {confirmRestore} from './execute.js'

// Recovery is observational. Never call the writer, even if the old content is intact.
export function reconcile(db:DatabaseSync,batch:string,source:string) {
  const row=db.prepare(`SELECT i.action_id,b.workspace,a.step_id,a.task_id,a.run_id FROM restore_items i
    JOIN restore_batches b ON b.id=i.batch JOIN actions a ON a.id=i.action_id
    WHERE i.batch=? AND i.source=? AND i.status='intent'`).get(batch,source)
  if(!row) return
  const id=String(row.action_id),workspace=String(row.workspace)
  try {
    const action=getAction(db,workspace,id)
    const group=chains(db,workspace).find(c=>c.latest.action_id===source)
    if(!action||!group?.current||action.status!=='intent'||action.resolvedPath!==group.latest.resolved_path||
      action.proposed.id!==group.earliest.original_id||action.original.id!==group.latest.proposed_id) throw new Error('STALE')
    verified(db,action.original.id)
    confirmRestore(db,workspace,action,group)
  } catch {
    transaction(db,()=>{
      if(!db.prepare("UPDATE restore_items SET status='verify' WHERE action_id=? AND status='intent'").run(id).changes) return
      db.prepare("UPDATE actions SET status='verify',result='restore_unconfirmed' WHERE id=?").run(id)
      db.prepare("UPDATE runs SET status='waiting',ended_at=?,result='manual_verification' WHERE id=?").run(new Date().toISOString(),String(row.run_id))
      db.prepare("UPDATE steps SET status='waiting',checkpoint='manual_verification' WHERE id=?").run(String(row.step_id))
      db.prepare("UPDATE tasks SET status='waiting',version=version+1 WHERE id=? AND status='completed'").run(String(row.task_id))
      db.prepare('DELETE FROM target_locks WHERE action_id=?').run(id)
      appendTaskEvent(db,String(row.task_id),'restore.verify','恢复结果待人工核实 · '+id)
    })
  }
}

export function recoverRestores(db:DatabaseSync) {
  db.exec("UPDATE restore_items SET status='INTERRUPTED' WHERE status='pending'")
  for(const row of db.prepare("SELECT batch,source FROM restore_items WHERE status='intent'").all()) {
    reconcile(db,String(row.batch),String(row.source))
  }
}
