import {recoverRestores} from '../restore/recovery.js'
import type { DatabaseSync } from 'node:sqlite'
import { completeAction, getAction } from './actions.js'
import { readWorkspaceFile, resolveWorkspaceTarget } from './file-tools.js'
import { appendTaskEvent } from '../storage/task-events.js'

export function recoverActions(db: DatabaseSync): void {
  recoverRestores(db)
  const rows = db.prepare("SELECT a.id, t.workspace FROM actions a JOIN tasks t ON t.id = a.task_id WHERE a.status = 'intent' AND NOT EXISTS (SELECT 1 FROM restore_items i WHERE i.action_id=a.id)").all()
  for (const row of rows) {
    const id = String(row.id)
    const workspace = String(row.workspace)
    const action = getAction(db, workspace, id)
    if (!action?.proposed.bytes) throw new Error('MISSING_ACTION_SNAPSHOT')
    let matches = false
    try {
      matches = resolveWorkspaceTarget(workspace, action.target) === action.resolvedPath && readWorkspaceFile(workspace, action.target).equals(action.proposed.bytes)
    } catch { matches = false }
    if (matches) { completeAction(db, workspace, id, true); continue }
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare("UPDATE actions SET status = 'verify', result = 'result_unconfirmed' WHERE id = ? AND status = 'intent'").run(id)
      if (action.executionRunId) db.prepare("UPDATE runs SET status = 'waiting', ended_at = ?, result = 'manual_verification' WHERE id = ? AND status = 'running'").run(new Date().toISOString(), action.executionRunId)
      db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'manual_verification' WHERE id = ?").run(action.stepId)
      db.prepare("UPDATE tasks SET status = 'waiting', version = version + 1 WHERE id = ?").run(action.taskId)
      appendTaskEvent(db, action.taskId, 'action.verify', `动作 ${id} 的文件结果待人工核实`)
      db.prepare('DELETE FROM target_locks WHERE action_id = ?').run(id)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
}
