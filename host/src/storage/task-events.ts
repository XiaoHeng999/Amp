import type { DatabaseSync } from 'node:sqlite'

export interface StoredTaskEvent { taskId: string; seq: number; kind: string; text: string }

export function appendTaskEvent(db: DatabaseSync, taskId: string, kind: string, text: string): StoredTaskEvent {
  const row = db.prepare(`INSERT INTO task_events (task_id, seq, kind, text)
    VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM task_events WHERE task_id = ?), ?, ?)
    RETURNING seq`).get(taskId, taskId, kind, text)
  if (typeof row?.seq !== 'number') throw new Error('Failed to allocate task event sequence')
  return { taskId, seq: row.seq, kind, text }
}
