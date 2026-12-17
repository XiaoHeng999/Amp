import { createHash } from 'node:crypto'
import { copyFile, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { openDatabase } from './database.js'

function manifest(db:DatabaseSync) {
  const hash=createHash('sha256')
  const counts:number[]=[]
  for(const query of [
    'SELECT p.*,a.original_id,a.proposed_id,a.target,a.task_id FROM file_checkpoints p JOIN actions a ON p.action_id=a.id ORDER BY p.seq',
    'SELECT * FROM restore_batches ORDER BY id',
    'SELECT * FROM restore_items ORDER BY batch,source'
  ]) {
    let count=0
    for(const row of db.prepare(query).iterate()) {hash.update(JSON.stringify(row));count++}
    counts.push(count)
  }
  return JSON.stringify({format:1,checkpoints:counts[0],batches:counts[1],items:counts[2],digest:hash.digest('hex')})
}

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
      if(copy.prepare('SELECT 1 FROM schema_migrations WHERE version>=58').get())
        await writeFile(join(backupDir,'checkpoints.json'),manifest(copy))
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
    const expected=await readFile(join(backupDir,'checkpoints.json'),'utf8').catch((error:unknown)=>{
      if(error instanceof Error && 'code' in error && error.code==='ENOENT') return null
      throw error
    })
    const db = openDatabase(dataDir)
    if(expected!==null && manifest(db)!==expected) {
      db.close()
      throw new Error('RESTORE_CHECKPOINT_MISMATCH')
    }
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
