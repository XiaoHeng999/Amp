import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'

export interface ScheduledTrigger {
  id: string
  taskId: string
  timezone: string
  triggerAt: string
  reason: string
  status: 'pending' | 'fired' | 'skipped'
  outcome: string | null
}

export function scheduleTrigger(db: DatabaseSync, workspace: string, taskId: string, timezone: string, triggerAt: string, reason: string, questionId?: string): ScheduledTrigger {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)) throw new Error('TASK_NOT_FOUND')
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }) } catch { throw new Error('INVALID_TIMEZONE') }
  if (!Number.isFinite(Date.parse(triggerAt)) || new Date(triggerAt).toISOString() !== triggerAt || !reason.trim()) throw new Error('INVALID_TRIGGER')
  if (questionId && !db.prepare('SELECT 1 FROM questions q JOIN steps s ON s.id = q.step_id WHERE q.id = ? AND s.task_id = ?').get(questionId, taskId)) throw new Error('QUESTION_NOT_FOUND')
  const id = randomUUID()
  db.prepare("INSERT INTO schedule_triggers (id, task_id, timezone, trigger_at, reason, status, question_id) VALUES (?, ?, ?, ?, ?, 'pending', ?)").run(id, taskId, timezone, triggerAt, reason, questionId ?? null)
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

export function wakeScheduledQuestion(db: DatabaseSync, workspace: string, triggerId: string, now: string): string | null {
  if (!Number.isFinite(Date.parse(now))) throw new Error('INVALID_TRIGGER_TIME')
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT g.task_id, g.question_id, g.status, g.trigger_at, q.status AS question_status,
      q.step_id, t.status AS task_status FROM schedule_triggers g JOIN tasks t ON t.id = g.task_id
      LEFT JOIN questions q ON q.id = g.question_id WHERE g.id = ? AND t.workspace = ?`).get(triggerId, workspace)
    if (!row || row.status !== 'pending') { db.exec('COMMIT'); return null }
    if (Date.parse(now) < Date.parse(String(row.trigger_at))) throw new Error('TRIGGER_NOT_DUE')
    if (!row.question_id) throw new Error('TRIGGER_HAS_NO_QUESTION')
    if (row.question_status !== 'open' || row.task_status !== 'waiting') {
      db.prepare("UPDATE schedule_triggers SET status = 'skipped', outcome = 'waiting_record_consumed' WHERE id = ?").run(triggerId)
      db.exec('COMMIT')
      return null
    }
    const runId = randomUUID()
    db.prepare("UPDATE questions SET status = 'consumed' WHERE id = ? AND status = 'open'").run(String(row.question_id))
    db.prepare('INSERT INTO runs (id, step_id, reason, status, started_at) VALUES (?, ?, ?, ?, ?)').run(runId, String(row.step_id), `schedule:${triggerId}`, 'running', now)
    db.prepare("UPDATE steps SET status = 'running', checkpoint = 'scheduled_wake' WHERE id = ?").run(String(row.step_id))
    db.prepare("UPDATE tasks SET status = 'running', version = version + 1 WHERE id = ?").run(String(row.task_id))
    db.prepare("UPDATE schedule_triggers SET status = 'fired', outcome = ? WHERE id = ?").run(runId, triggerId)
    appendTaskEvent(db, String(row.task_id), 'task.resumed', `定时触发 ${triggerId} 已唤醒 Run ${runId}`)
    db.exec('COMMIT')
    return runId
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
