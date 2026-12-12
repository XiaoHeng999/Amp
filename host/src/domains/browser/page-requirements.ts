import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../../storage/snapshots.js'

export interface PageRequirement { id: string; taskId: string; url: string; text: string }

export function registerPageRequirement(db: DatabaseSync, taskId: string, page: { url: string; text: string }): PageRequirement {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) throw new Error('TASK_NOT_FOUND')
  const url = new URL(page.url)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('INVALID_PAGE_URL')
  if (!page.text.trim()) throw new Error('EMPTY_PAGE_REQUIREMENT')
  const id = randomUUID()
  const text = saveBytes(db, Buffer.from(page.text))
  db.prepare('INSERT INTO page_requirements (id, task_id, source_url, text_id) VALUES (?, ?, ?, ?)').run(id, taskId, url.href, text.id)
  return { id, taskId, url: url.href, text: page.text }
}

export function getPageRequirement(db: DatabaseSync, id: string): PageRequirement | null {
  const row = db.prepare('SELECT * FROM page_requirements WHERE id = ?').get(id)
  if (!row) return null
  const bytes = getSnapshot(db, String(row.text_id))?.bytes
  if (!bytes) throw new Error('PAGE_TEXT_MISSING')
  return { id, taskId: String(row.task_id), url: String(row.source_url), text: bytes.toString('utf8') }
}
