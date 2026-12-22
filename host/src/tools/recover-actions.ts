import {recoverRestores} from '../restore/recovery.js'
import type { DatabaseSync } from 'node:sqlite'
import { markUnconfirmed,completeAction, getAction } from './actions.js'
import { readWorkspaceFile, resolveWorkspaceTarget } from './file-tools.js'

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
    markUnconfirmed(db,action)
  }
}
