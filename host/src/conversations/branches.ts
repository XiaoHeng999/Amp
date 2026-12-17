import {randomUUID} from 'node:crypto'
import type {BranchChange} from '../../../contracts/conversation.js'
import {getConversation} from './store.js'
import {changed} from './notify.js'

import type { DatabaseSync } from 'node:sqlite'
import type { Conversation } from '../../../contracts/conversation.js'

// Parameters are always an authorized branch ID and its conversation ID.
export const lineage=`WITH RECURSIVE path(id,parent_id,seq) AS (
  SELECT m.id,m.parent_id,m.seq FROM branches b JOIN messages m ON b.head_message_id=m.id
  WHERE b.id=? AND b.conversation_id=?
  UNION ALL SELECT m.id,m.parent_id,m.seq FROM messages m JOIN path p ON m.id=p.parent_id
  WHERE m.seq<p.seq
)`

export function anchor(db:DatabaseSync,c:Conversation,id:string) {
  const row=db.prepare(lineage+` SELECT m.id,m.parent_id,m.turn_id,m.role,m.state,t.intent,t.status,t.outcome
    FROM path p JOIN messages m ON p.id=m.id JOIN turns t ON t.id=m.turn_id WHERE m.id=?
      AND NOT EXISTS(SELECT 1 FROM path prev JOIN messages x ON prev.id=x.id JOIN turns prior ON x.turn_id=prior.id
        WHERE prev.seq<p.seq AND prior.status IN ('queued','running'))`).get(c.branchId,c.id,id)
  if(!row || row.state==='streaming' || row.status==='queued'||row.status==='running') throw new Error('HEAD_CHANGED')
  return row
}

export function branches(db:DatabaseSync,id:string) {
  return db.prepare(`SELECT b.id,o.parent_branch,o.origin_id,o.operation FROM branches b
    LEFT JOIN branch_origins o ON o.branch_id=b.id WHERE b.conversation_id=? ORDER BY b.rowid`).all(id).map(r=>({
      id:String(r.id),parent:r.parent_branch?String(r.parent_branch):null,
      originId:r.origin_id?String(r.origin_id):null,operation:String(r.operation??'root')
    }))
}

export function activate(db:DatabaseSync,c:Conversation,target:string) {
  if(!db.isTransaction || target===c.branchId) throw new Error('HEAD_CHANGED')
  db.prepare('UPDATE branches SET label=id,revision=revision+1 WHERE id=?').run(c.branchId)
  if(!db.prepare("UPDATE branches SET label='main',revision=revision+1 WHERE id=? AND conversation_id=?").run(target,c.id).changes)
    throw new Error('HEAD_CHANGED')
  db.prepare("UPDATE turn_queue SET hold='returned' WHERE hold='branch' AND turn_id IN (SELECT id FROM turns WHERE branch_id=?)").run(target)
  db.prepare('DELETE FROM work_schedule WHERE task_id IN (SELECT task_id FROM turn_tasks WHERE conversation_id=?)').run(c.id)
  db.prepare(`INSERT INTO conversation_events(conversation_id,seq,kind,source_key)
    SELECT ?,max(seq)+1,'branch.changed',? FROM conversation_events WHERE conversation_id=?`).run(c.id,randomUUID(),c.id)
  changed(c.id)
}

export function fork(db:DatabaseSync,c:Conversation,origin:string,head:string|null,operation:string) {
  const id=randomUUID()
  db.prepare('INSERT INTO branches(id,conversation_id,label,head_message_id) VALUES(?,?,?,?)').run(id,c.id,id,head)
  db.prepare('INSERT INTO branch_origins VALUES(?,?,?,?)').run(id,c.branchId,origin,operation)
  for(const branch of [c.branchId,id]) {
    db.prepare('INSERT OR IGNORE INTO branch_baselines SELECT ?,coalesce(max(rowid),0),(SELECT coalesce(max(seq),0) FROM file_checkpoints) FROM artifacts').run(branch)
  }
  activate(db,c,id)
  return id
}

export function changeBranch(db:DatabaseSync,workspace:string,input:BranchChange) {
  const c=getConversation(db,workspace,input.conversationId)
  if(c.branchId!==input.branchId || c.revision!==input.revision ||
    db.prepare('SELECT archived_at FROM conversations WHERE id=?').get(c.id)?.archived_at) throw new Error('HEAD_CHANGED')
  if(input.op==='switch') activate(db,c,input.target)
  else {
    anchor(db,c,input.target)
    fork(db,c,input.target,input.target,'fork')
  }
  return getConversation(db,workspace,c.id)
}

// The standalone task page acts independently. Commands issued by a conversation
// must still own the task when they reach the Host, even after another window switches.
export function assertBranchCommand(db:DatabaseSync,workspace:string,input:{branchId:unknown;taskId?:unknown;actionId?:unknown}) {
  const taskId='actionId' in input && typeof input.actionId==='string'
    ? db.prepare('SELECT task_id FROM actions WHERE id=?').get(input.actionId)?.task_id
    : 'taskId' in input ? input.taskId : null
  if(typeof input.branchId!=='string'||typeof taskId!=='string'||!db.prepare(`SELECT 1 FROM branch_tasks l
    JOIN branches b ON b.id=l.branch_id JOIN conversations c ON b.conversation_id=c.id
    WHERE b.label='main' AND b.id=? AND l.task_id=? AND c.workspace=? AND c.archived_at IS NULL`).get(input.branchId,taskId,workspace))
    throw new Error('HEAD_CHANGED')
}

// Compare recorded deliveries only. Browsing never opens a project path.
export function deliveries(db:DatabaseSync,c:Conversation,workspace:string) {
  const base=db.prepare('SELECT checkpoint_cursor FROM branch_baselines WHERE branch_id=?').get(c.branchId)
  if(!base) return []
  return db.prepare(`WITH relevant AS (
      SELECT a.target FROM artifacts a JOIN branch_tasks l ON a.task_id=l.task_id
      JOIN branches b ON b.id=l.branch_id WHERE b.conversation_id=?
    ), ranked AS (
      SELECT a.target,coalesce(f.version,0) version,coalesce(f.actual_id,a.proposed_id) actual_id,p.seq n
      FROM file_checkpoints p JOIN actions a ON a.id=p.action_id JOIN tasks t ON a.task_id=t.id
      LEFT JOIN artifacts f ON p.artifact_id=f.id
      WHERE t.workspace=? AND a.target IN (SELECT target FROM relevant)
    )
    SELECT now.target,now.version,now.actual_id,old.version previous,old.actual_id original
    FROM ranked now LEFT JOIN ranked old ON old.n=(SELECT max(n) FROM ranked WHERE target=now.target AND n<=?)
    WHERE now.n=(SELECT max(n) FROM ranked WHERE target=now.target) ORDER BY now.n DESC`)
    .all(c.id,workspace,Number(base.checkpoint_cursor)).map(r=>({
      path:String(r.target),version:Number(r.version),digest:String(r.actual_id),
      previous:r.previous===null?null:Number(r.previous),original:r.original===null?null:String(r.original)
    }))
}
