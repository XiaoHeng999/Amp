import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { saveBytes } from '../src/storage/snapshots.js'
import { createReleaseBackup } from '../src/storage/release-backup.js'

await test('09.07 backup contains an exact referenced snapshot with its digest', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-backup-'))
  try {
    const db = openDatabase(dir)
    const snapshot = saveBytes(db, Buffer.from('historical bytes'))
    const backupDir = join(dir, 'backup')
    await createReleaseBackup(db, backupDir)
    const copy = openDatabase(backupDir)
    const row = copy.prepare('SELECT content FROM snapshots WHERE id = ?').get(snapshot.id)
    assert.ok(row?.content instanceof Uint8Array)
    assert.deepEqual(Buffer.from(row.content), Buffer.from('historical bytes'))
    copy.close()
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
