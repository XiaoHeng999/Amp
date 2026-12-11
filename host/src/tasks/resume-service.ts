import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'

export interface RunResult { taskId: string; stepId: string; runId: string; version: number }

export function startRun(db: DatabaseSync, workspace: string, taskId: string, reason: string): RunResult {
  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT id, goal, version, status FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
    if (!task || task.status !== 'ready') throw new Error('TASK_NOT_READY')
    const stepId = randomUUID()
    const runId = randomUUID()
    db.prepare('INSERT INTO steps (id, task_id, goal, status) VALUES (?, ?, ?, ?)').run(stepId, taskId, String(task.goal), 'running')
    db.prepare('INSERT INTO runs (id, step_id, reason, status, started_at) VALUES (?, ?, ?, ?, ?)').run(runId, stepId, reason, 'running', new Date().toISOString())
    db.prepare("UPDATE tasks SET status = 'running', version = version + 1 WHERE id = ?").run(taskId)
    appendTaskEvent(db, taskId, 'run.started', `Run ${runId} 已启动：${reason}`)
    db.exec('COMMIT')
    return { taskId, stepId, runId, version: Number(task.version) + 1 }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function waitForQuestion(db: DatabaseSync, workspace: string, runId: string, question: string): { questionId: string; version: number } {
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT r.status AS run_status, r.step_id, s.task_id, t.version
      FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
      WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!row || row.run_status !== 'running') throw new Error('RUN_NOT_ACTIVE')
    const stepId = String(row.step_id)
    const taskId = String(row.task_id)
    const questionId = randomUUID()
    db.prepare("INSERT INTO questions (id, step_id, run_id, text, status) VALUES (?, ?, ?, ?, 'open')").run(questionId, stepId, runId, question)
    db.prepare("UPDATE runs SET status = 'waiting', ended_at = ?, result = 'question' WHERE id = ?").run(new Date().toISOString(), runId)
    db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'awaiting_reply' WHERE id = ?").run(stepId)
    db.prepare("UPDATE tasks SET status = 'waiting', version = version + 1 WHERE id = ?").run(taskId)
    appendTaskEvent(db, taskId, 'task.waiting', `步骤 ${stepId} 等待回复，问题 ${questionId}：${question}`)
    db.exec('COMMIT')
    return { questionId, version: Number(row.version) + 1 }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export interface WaitingQuestion { id: string; stepId: string; runId: string; text: string }

export function getWaitingQuestions(db: DatabaseSync, workspace: string, taskId: string): WaitingQuestion[] {
  const rows = db.prepare(`SELECT q.id, q.step_id, q.run_id, q.text FROM questions q
    JOIN steps s ON s.id = q.step_id JOIN tasks t ON t.id = s.task_id
    WHERE t.id = ? AND t.workspace = ? AND q.status = 'open' ORDER BY q.rowid`).all(taskId, workspace)
  return rows.map(row => ({ id: String(row.id), stepId: String(row.step_id), runId: String(row.run_id), text: String(row.text) }))
}
