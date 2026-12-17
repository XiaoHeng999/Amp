import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'

export interface TaskSnapshot { id: string; workspace: string; goal: string; version: number; status: string }
export interface TaskEvent { taskId: string; seq: number; kind: string; text: string }
export interface CreateResult { taskId: string; version: number }

export function insertTask(db:DatabaseSync,workspace:string,taskId:string,requestId:string,goal:string) {
  if (!db.isTransaction) throw new Error('TRANSACTION_REQUIRED')
  db.prepare('INSERT INTO tasks (id, workspace, goal, version) VALUES (?, ?, ?, 1)').run(taskId, workspace, goal)
  appendTaskEvent(db, taskId, 'task.created', `任务已创建：${goal}`)
  db.prepare('INSERT INTO command_receipts (workspace, request_id, task_id, goal) VALUES (?, ?, ?, ?)').run(workspace, requestId, taskId, goal)
}

export function createTask(db: DatabaseSync, workspace: string, requestId: string, goal: string, beforeCommit?: () => void): CreateResult {
  const receipt = db.prepare('SELECT task_id, goal FROM command_receipts WHERE workspace = ? AND request_id = ?').get(workspace, requestId)
  if (receipt) {
    if (receipt.goal !== goal) throw new TaskConflictError()
    return { taskId: String(receipt.task_id), version: 1 }
  }
  const taskId = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    insertTask(db,workspace,taskId,requestId,goal)
    beforeCommit?.()
    db.exec('COMMIT')
    return { taskId, version: 1 }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export class TaskConflictError extends Error {
  readonly code = 'REQUEST_CONFLICT'
  constructor() { super('Request ID was already used with a different goal') }
}

export function getTask(db: DatabaseSync, workspace: string, taskId: string): TaskSnapshot | null {
  const row = db.prepare('SELECT id, workspace, goal, version, status FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
  if (!row) return null
  return { id: String(row.id), workspace: String(row.workspace), goal: String(row.goal), version: Number(row.version), status: String(row.status) }
}

export function listTasks(db: DatabaseSync, workspace: string): TaskSnapshot[] {
  return db.prepare('SELECT id, workspace, goal, version, status FROM tasks WHERE workspace = ? ORDER BY rowid DESC').all(workspace).map(row => ({
    id: String(row.id), workspace: String(row.workspace), goal: String(row.goal), version: Number(row.version), status: String(row.status),
  }))
}

export function getEvents(db: DatabaseSync, workspace: string, taskId: string, afterSeq: number): TaskEvent[] | null {
  if (!getTask(db, workspace, taskId)) return null
  const rows = db.prepare('SELECT task_id, seq, kind, text FROM task_events WHERE task_id = ? AND seq > ? ORDER BY seq').all(taskId, afterSeq)
  return rows.map(row => ({ taskId: String(row.task_id), seq: Number(row.seq), kind: String(row.kind), text: String(row.text) }))
}
