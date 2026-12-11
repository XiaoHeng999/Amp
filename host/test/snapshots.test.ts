import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { captureOriginal, getSnapshot, saveBytes } from '../src/storage/snapshots.js'

await test('04.03 original snapshot remains immutable after editing the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-snapshot-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'before')
    const old = captureOriginal(db, dir, 'source.txt')
    writeFileSync(join(dir, 'source.txt'), 'after')
    assert.deepEqual(getSnapshot(db, old.id)?.bytes, Buffer.from('before'))
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

