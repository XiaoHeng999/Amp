import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from './snapshots.js'
import type { Action } from '../tools/actions.js'

export interface Artifact { id: string; taskId: string; stepId: string; runId: string; actionId: string; target: string; originalId: string; actualId: string; version: number; createdAt: string }

function fromRow(row: Record<string, unknown>): Artifact {
  return { id: String(row.id), taskId: String(row.task_id), stepId: String(row.step_id), runId: String(row.run_id), actionId: String(row.action_id), target: String(row.target), originalId: String(row.original_id), actualId: String(row.actual_id), version: Number(row.version), createdAt: String(row.created_at) }
}

export function registerArtifact(db: DatabaseSync, action: Action, actualBytes: Buffer): Artifact {
  const actual = saveBytes(db, actualBytes)
  const version = Number(db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM artifacts WHERE task_id = ?').get(action.taskId)?.version)
  const id = randomUUID()
  db.prepare('INSERT INTO artifacts (id, task_id, step_id, run_id, action_id, target, original_id, actual_id, version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, action.taskId, action.stepId, action.executionRunId, action.id, action.target, action.original.id, actual.id, version, new Date().toISOString())
  const artifact = getArtifact(db, id)
  if (!artifact) throw new Error('MISSING_ARTIFACT')
  return artifact
}

export function getArtifact(db: DatabaseSync, id: string): Artifact | null {
  const row = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id)
  return row ? fromRow(row) : null
}

export function listArtifacts(db: DatabaseSync, taskId: string): Artifact[] {
  return db.prepare('SELECT * FROM artifacts WHERE task_id = ? ORDER BY version DESC').all(taskId).map(fromRow)
}

export function artifactBytes(db: DatabaseSync, artifact: Artifact): Buffer {
  const snapshot = getSnapshot(db, artifact.actualId)
  if (!snapshot?.bytes) throw new Error('MISSING_ARTIFACT_BYTES')
  return snapshot.bytes
}
