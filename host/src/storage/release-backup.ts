import { createHash } from 'node:crypto'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { openDatabase } from './database.js'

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

export async function restoreReleaseBackup(backupDir: string, dataDir: string): Promise<DatabaseSync> {
  await mkdir(dataDir, { recursive: false })
  try {
    await copyFile(join(backupDir, 'amp.sqlite'), join(dataDir, 'amp.sqlite'))
    const db = openDatabase(dataDir)
    const result = db.prepare('PRAGMA integrity_check').get()
    if (result?.integrity_check !== 'ok') {
      db.close()
      throw new Error('RESTORE_DATABASE_CORRUPT')
    }
    db.prepare(`UPDATE actions SET status = 'verify', result = 'restore_missing_snapshot'
      WHERE status IN ('pending', 'intent') AND (
        NOT EXISTS (SELECT 1 FROM snapshots WHERE snapshots.id = actions.original_id)
        OR NOT EXISTS (SELECT 1 FROM snapshots WHERE snapshots.id = actions.proposed_id)
      )`).run()
    return db
  } catch (error) {
    await rm(dataDir, { recursive: true, force: true })
    throw error
  }
}
