import {analyzeOutline} from './outline.js'
import {randomUUID} from 'node:crypto'
import {readWorkspaceFile} from '../../tools/file-tools.js'
import {assertSnapshot,type PcbSnapshot} from './project.js'
export {readPcbProject,snapshotPcbProject,type PcbProject,type PcbSnapshot} from './project.js'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../../storage/snapshots.js'

import {renderPcbSvg} from './preview.js'
export {renderPcbSvg} from './preview.js'

export interface PcbRuleIssue { code: string; detail: string }

export function checkPcbRules(snapshot: PcbSnapshot): PcbRuleIssue[] {
  const {report}=analyzeOutline(assertSnapshot(snapshot))
  if (report.status==='closed') return []
  if (report.status==='missing') return [{code:'MISSING_BOARD_OUTLINE',detail:'No Edge.Cuts geometry found'}]
  return [{code:'PCB_OUTLINE_'+report.status.toUpperCase(),detail:JSON.stringify(report)}]
}

export interface PcbDelivery { id: string; taskId: string; version: number; preview: Buffer; issues: PcbRuleIssue[]; files: { name: string; bytes: Buffer }[] }

export function registerPcbDelivery(db: DatabaseSync, taskId: string, snapshot: PcbSnapshot): PcbDelivery {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) throw new Error('TASK_NOT_FOUND')
  const board = snapshot.files.find(file => file.endsWith('.kicad_pcb'))
  if (!board) throw new Error('PCB_BOARD_MISSING')
  assertSnapshot(snapshot)
  const preview = saveBytes(db, renderPcbSvg(readWorkspaceFile(snapshot.path, board)))
  const issues = checkPcbRules(snapshot)
  const id = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT INTO pcb_deliveries (id, task_id, version, preview_id, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, taskId, snapshot.version, preview.id, JSON.stringify(issues), new Date().toISOString())
    for (const name of snapshot.files) {
      const content = saveBytes(db, readWorkspaceFile(snapshot.path, name))
      db.prepare('INSERT INTO pcb_delivery_files (delivery_id, name, snapshot_id) VALUES (?, ?, ?)').run(id, name, content.id)
    }
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  const result = listPcbDeliveries(db, taskId).find(item => item.id === id)
  if (!result) throw new Error('PCB_DELIVERY_NOT_FOUND')
  return result
}

export function listPcbDeliveries(db: DatabaseSync, taskId: string): PcbDelivery[] {
  return db.prepare('SELECT * FROM pcb_deliveries WHERE task_id = ? ORDER BY version DESC').all(taskId).map(row => {
    const preview = getSnapshot(db, String(row.preview_id))?.bytes
    if (!preview) throw new Error('PCB_PREVIEW_MISSING')
    const parsed: unknown = JSON.parse(String(row.report_json))
    if (!Array.isArray(parsed)) throw new Error('INVALID_PCB_REPORT')
    const items: unknown[] = parsed
    if (items.some(value => typeof value !== 'object' || value === null || !('code' in value) || typeof value.code !== 'string' || !('detail' in value) || typeof value.detail !== 'string')) throw new Error('INVALID_PCB_REPORT')
    const files = db.prepare('SELECT * FROM pcb_delivery_files WHERE delivery_id = ? ORDER BY name').all(String(row.id)).map(file => {
      const bytes = getSnapshot(db, String(file.snapshot_id))?.bytes
      if (!bytes) throw new Error('PCB_FILE_MISSING')
      return { name: String(file.name), bytes }
    })
    return { id: String(row.id), taskId, version: Number(row.version), preview, issues: parsed as PcbRuleIssue[], files }
  })
}
