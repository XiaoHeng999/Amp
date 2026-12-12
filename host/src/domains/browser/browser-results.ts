import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../../storage/snapshots.js'
import type { BrowserCapture } from './browser-workflow.js'

export interface BrowserResult extends BrowserCapture { id: string; taskId: string; screenshotId: string }

export function registerBrowserResult(db: DatabaseSync, taskId: string, capture: BrowserCapture): BrowserResult {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) throw new Error('TASK_NOT_FOUND')
  const screenshot = saveBytes(db, capture.screenshot)
  const id = randomUUID()
  db.prepare('INSERT INTO browser_results (id, task_id, source_url, result_url, screenshot_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, taskId, capture.sourceUrl, capture.resultUrl, screenshot.id, new Date().toISOString())
  return { id, taskId, ...capture, screenshotId: screenshot.id }
}

export function listBrowserResults(db: DatabaseSync, taskId: string): BrowserResult[] {
  return db.prepare('SELECT * FROM browser_results WHERE task_id = ? ORDER BY created_at DESC').all(taskId).map(row => {
    const screenshot = getSnapshot(db, String(row.screenshot_id))?.bytes
    if (!screenshot) throw new Error('BROWSER_SCREENSHOT_MISSING')
    return { id: String(row.id), taskId, sourceUrl: String(row.source_url), resultUrl: String(row.result_url), screenshotId: String(row.screenshot_id), screenshot }
  })
}
