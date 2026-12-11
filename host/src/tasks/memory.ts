import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface Memory { id: string; workspace: string; sourceTaskId: string; content: string; createdAt: string }

export function saveMemory(db: DatabaseSync, workspace: string, sourceTaskId: string, content: string): Memory {
  if (!content.trim()) throw new Error('INVALID_MEMORY')
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(sourceTaskId, workspace)) throw new Error('TASK_NOT_FOUND')
  const memory = { id: randomUUID(), workspace, sourceTaskId, content, createdAt: new Date().toISOString() }
  db.prepare('INSERT INTO memories (id, workspace, source_task_id, content, created_at) VALUES (?, ?, ?, ?, ?)').run(memory.id, workspace, sourceTaskId, content, memory.createdAt)
  return memory
}

export function getMemory(db: DatabaseSync, workspace: string, id: string): Memory | null {
  const row = db.prepare('SELECT * FROM memories WHERE id = ? AND workspace = ? AND deleted_at IS NULL').get(id, workspace)
  return row ? { id, workspace, sourceTaskId: String(row.source_task_id), content: String(row.content), createdAt: String(row.created_at) } : null
}

export function listMemories(db: DatabaseSync, workspace: string): Memory[] {
  return db.prepare('SELECT id, source_task_id, content, created_at FROM memories WHERE workspace = ? AND deleted_at IS NULL ORDER BY created_at, rowid').all(workspace).map(row => ({
    id: String(row.id), workspace, sourceTaskId: String(row.source_task_id), content: String(row.content), createdAt: String(row.created_at),
  }))
}

export function deleteMemory(db: DatabaseSync, workspace: string, id: string): boolean {
  const result = db.prepare('UPDATE memories SET deleted_at = ? WHERE id = ? AND workspace = ? AND deleted_at IS NULL').run(new Date().toISOString(), id, workspace)
  return Number(result.changes) === 1
}
