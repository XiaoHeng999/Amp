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
