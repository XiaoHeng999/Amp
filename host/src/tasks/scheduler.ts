import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface ScheduledTrigger {
  id: string
  taskId: string
  timezone: string
  triggerAt: string
  reason: string
  status: 'pending' | 'fired' | 'skipped'
  outcome: string | null
}

export function scheduleTrigger(db: DatabaseSync, workspace: string, taskId: string, timezone: string, triggerAt: string, reason: string): ScheduledTrigger {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)) throw new Error('TASK_NOT_FOUND')
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }) } catch { throw new Error('INVALID_TIMEZONE') }
  if (!Number.isFinite(Date.parse(triggerAt)) || new Date(triggerAt).toISOString() !== triggerAt || !reason.trim()) throw new Error('INVALID_TRIGGER')
  const id = randomUUID()
  db.prepare("INSERT INTO schedule_triggers (id, task_id, timezone, trigger_at, reason, status) VALUES (?, ?, ?, ?, ?, 'pending')").run(id, taskId, timezone, triggerAt, reason)
  return { id, taskId, timezone, triggerAt, reason, status: 'pending', outcome: null }
}

export function getTrigger(db: DatabaseSync, workspace: string, id: string): ScheduledTrigger | null {
  const row = db.prepare(`SELECT s.* FROM schedule_triggers s JOIN tasks t ON t.id = s.task_id
    WHERE s.id = ? AND t.workspace = ?`).get(id, workspace)
  if (!row) return null
  return { id, taskId: String(row.task_id), timezone: String(row.timezone), triggerAt: String(row.trigger_at), reason: String(row.reason), status: row.status === 'fired' ? 'fired' : row.status === 'skipped' ? 'skipped' : 'pending', outcome: row.outcome === null ? null : String(row.outcome) }
}

export function processOverdueTriggers(db: DatabaseSync, now: string): number {
  if (!Number.isFinite(Date.parse(now)) || new Date(now).toISOString() !== now) throw new Error('INVALID_TRIGGER_TIME')
  const result = db.prepare(`UPDATE schedule_triggers SET status = 'skipped', outcome = 'missed_during_shutdown'
    WHERE status = 'pending' AND trigger_at < ?`).run(now)
  return Number(result.changes)
}
