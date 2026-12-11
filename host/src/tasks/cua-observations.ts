import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../storage/snapshots.js'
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
