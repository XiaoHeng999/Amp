import { createHash } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'

export async function createReleaseBackup(db: DatabaseSync, backupDir: string): Promise<string> {
  await mkdir(backupDir, { recursive: false })
  const target = join(backupDir, 'amp.sqlite')
  try {
    await backup(db, target)
    const copy = new DatabaseSync(target)
    try {
      const violations = copy.prepare('PRAGMA foreign_key_check').all()
      if (violations.length) throw new Error('BACKUP_MISSING_REFERENCE')
      for (const row of copy.prepare('SELECT id, kind, content FROM snapshots').all()) {
        const bytes = row.content
        const digest = row.kind === 'missing' && bytes === null
          ? createHash('sha256').update('missing').digest('hex')
          : row.kind === 'bytes' && bytes instanceof Uint8Array
            ? createHash('sha256').update('bytes\0').update(bytes).digest('hex') : null
        if (digest !== row.id) throw new Error('BACKUP_SNAPSHOT_CORRUPT')
      }
    } finally { copy.close() }
    return target
  } catch (error) {
    await rm(backupDir, { recursive: true, force: true })
    throw error
  }
}
