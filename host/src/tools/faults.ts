import type { DatabaseSync } from 'node:sqlite'
import { getAction } from './actions.js'

export function armWriteFault(db: DatabaseSync, workspace: string, actionId: string): void {
  if (process.env.AMP_ENABLE_TEST_FAULTS !== '1') throw new Error('TEST_FAULTS_DISABLED')
  const action = getAction(db, workspace, actionId)
  if (!action) throw new Error('ACTION_NOT_FOUND')
  if (action.status !== 'pending') throw new Error('ACTION_NOT_PENDING')
  db.prepare('INSERT OR IGNORE INTO fault_actions (action_id) VALUES (?)').run(actionId)
}

export function consumeWriteFault(db: DatabaseSync, actionId: string): boolean {
  if (process.env.AMP_ENABLE_TEST_FAULTS !== '1') return false
  const result = db.prepare('UPDATE fault_actions SET fired = 1 WHERE action_id = ? AND fired = 0').run(actionId)
  return result.changes === 1
}
