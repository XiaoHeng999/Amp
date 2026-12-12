import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../../storage/snapshots.js'
import type { CuaWindow } from './cua-workflow.js'

export interface CuaObservation { runId: string; windowId: string; windowTitle: string; beforeId: string; before: Buffer; afterId: string | null; after: Buffer | null }

export function observeCuaWindow(db: DatabaseSync, runId: string, cua: CuaWindow): CuaObservation {
  if (!db.prepare('SELECT 1 FROM runs WHERE id = ?').get(runId)) throw new Error('RUN_NOT_FOUND')
  const binding = cua.getBinding()
  const before = saveBytes(db, cua.capture())
  db.prepare('INSERT INTO cua_observations (run_id, window_id, window_title, before_id) VALUES (?, ?, ?, ?)').run(runId, binding.id, binding.title, before.id)
  const observation = getCuaObservation(db, runId)
  if (!observation) throw new Error('CUA_OBSERVATION_NOT_FOUND')
  return observation
}

export function getCuaObservation(db: DatabaseSync, runId: string): CuaObservation | null {
  const row = db.prepare('SELECT * FROM cua_observations WHERE run_id = ?').get(runId)
  if (!row) return null
  const before = getSnapshot(db, String(row.before_id))?.bytes
  const after = row.after_id === null ? null : getSnapshot(db, String(row.after_id))?.bytes
  if (!before || (row.after_id !== null && !after)) throw new Error('CUA_SCREENSHOT_MISSING')
  return { runId, windowId: String(row.window_id), windowTitle: String(row.window_title), beforeId: String(row.before_id), before, afterId: row.after_id === null ? null : String(row.after_id), after: after ?? null }
}

export function captureCuaResult(db: DatabaseSync, runId: string, cua: CuaWindow): CuaObservation {
  const observation = getCuaObservation(db, runId)
  if (!observation) throw new Error('CUA_OBSERVATION_NOT_FOUND')
  const binding = cua.getBinding()
  if (binding.id !== observation.windowId || binding.title !== observation.windowTitle) throw new Error('CUA_WINDOW_MISMATCH')
  const after = saveBytes(db, cua.capture())
  db.prepare('UPDATE cua_observations SET after_id = ? WHERE run_id = ?').run(after.id, runId)
  const result = getCuaObservation(db, runId)
  if (!result) throw new Error('CUA_OBSERVATION_NOT_FOUND')
  return result
}

export function listCuaObservations(db: DatabaseSync, taskId: string): CuaObservation[] {
  return db.prepare('SELECT o.run_id FROM cua_observations o JOIN runs r ON r.id = o.run_id JOIN steps s ON s.id = r.step_id WHERE s.task_id = ? ORDER BY r.started_at DESC').all(taskId).map(row => getCuaObservation(db, String(row.run_id))).filter((value): value is CuaObservation => value !== null)
}
