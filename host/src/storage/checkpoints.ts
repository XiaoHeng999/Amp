import {lstatSync} from 'node:fs'
import {dirname} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import type {Action} from '../tools/actions.js'

export function identity(path:string,parent=false) {
  const stat=lstatSync(path,{bigint:true})
  if(stat.isSymbolicLink() || (parent?!stat.isDirectory():!stat.isFile()||stat.nlink!==1n)) throw new Error('INVALID_TARGET')
  return [stat.dev,stat.ino,stat.birthtimeNs,...(parent?[]:[stat.mtimeNs,stat.ctimeNs])].join('/')
}

// Always part of the transaction that confirms an action.
export function recordCheckpoint(db:DatabaseSync,action:Action,artifactId:string|null,source:string|null=null) {
  if(!db.isTransaction) throw new Error('TRANSACTION_REQUIRED')
  // Older release databases acquire read-only history when migration 57 runs.
  if(!db.prepare("SELECT 1 FROM schema_migrations WHERE version>=57").get()) return
  let file:string|null=null,parent:string|null=null
  try {
    parent=identity(dirname(action.resolvedPath),true)
    if(action.proposed.kind==='bytes') file=identity(action.resolvedPath)
  } catch { /* Keep provenance but disable automatic restoration. */ }
  db.prepare(`INSERT INTO file_checkpoints(action_id,artifact_id,source_turn,identity,parent_identity,restored_from)
    SELECT id,?,CASE WHEN ? IS NOT NULL THEN (SELECT source_turn FROM file_checkpoints WHERE action_id=?)
      ELSE (SELECT turn_id FROM turn_tasks WHERE task_id=actions.task_id ORDER BY rowid DESC LIMIT 1) END,?,?,?
    FROM actions WHERE id=? AND status='completed'`).run(artifactId,source,source,file,parent,source,action.id)
}

export function checkpoints(db:DatabaseSync,workspace:string) {
  return db.prepare(`SELECT p.*,a.task_id,a.target,a.resolved_path,a.original_id,a.proposed_id,a.approver,t.version,t.status,
    f.version artifact_version FROM file_checkpoints p JOIN actions a ON a.id=p.action_id
    JOIN tasks t ON t.id=a.task_id LEFT JOIN artifacts f ON f.id=p.artifact_id
    WHERE t.workspace=? AND a.status='completed' ORDER BY p.seq DESC`).all(workspace)
}
