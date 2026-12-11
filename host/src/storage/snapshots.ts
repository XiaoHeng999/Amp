import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { resolveWorkspaceTarget } from '../tools/file-tools.js'

export interface Snapshot { id: string; kind: 'bytes' | 'missing'; bytes: Buffer | null }

export function saveBytes(db: DatabaseSync, bytes: Buffer): Snapshot {
  const id = createHash('sha256').update('bytes\0').update(bytes).digest('hex')
  db.prepare("INSERT OR IGNORE INTO snapshots (id, kind, content) VALUES (?, 'bytes', ?)").run(id, bytes)
  return { id, kind: 'bytes', bytes: Buffer.from(bytes) }
}

export function saveMissing(db: DatabaseSync): Snapshot {
  const id = createHash('sha256').update('missing').digest('hex')
  db.prepare("INSERT OR IGNORE INTO snapshots (id, kind) VALUES (?, 'missing')").run(id)
  return { id, kind: 'missing', bytes: null }
}

export function captureOriginal(db: DatabaseSync, workspace: string, target: string): Snapshot {
  const path = resolveWorkspaceTarget(workspace, target)
  try {
    if (!statSync(path).isFile()) throw new Error('INVALID_TARGET')
    return saveBytes(db, readFileSync(path))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return saveMissing(db)
    throw error
  }
}

export function getSnapshot(db: DatabaseSync, id: string): Snapshot | null {
  const row = db.prepare('SELECT kind, content FROM snapshots WHERE id = ?').get(id)
  if (!row) return null
  if (row.kind === 'missing') return { id, kind: 'missing', bytes: null }
  if (row.kind !== 'bytes' || !(row.content instanceof Uint8Array)) throw new Error('INVALID_SNAPSHOT')
  return { id, kind: 'bytes', bytes: Buffer.from(row.content) }
}
