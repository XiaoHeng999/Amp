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

await test('04.04 missing target is distinct from a zero-byte file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-missing-'))
  try {
    const db = openDatabase(dir)
    const missing = captureOriginal(db, dir, 'absent.txt')
    writeFileSync(join(dir, 'empty.txt'), '')
    const empty = captureOriginal(db, dir, 'empty.txt')
    assert.equal(getSnapshot(db, missing.id)?.kind, 'missing')
    assert.equal(getSnapshot(db, empty.id)?.kind, 'bytes')
    assert.notEqual(missing.id, empty.id)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.05 proposed UTF-8 bytes round trip including newline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-proposal-'))
  try {
    const db = openDatabase(dir)
    const bytes = Buffer.from('第一行\n第二行\n')
    const proposal = saveBytes(db, bytes)
    assert.deepEqual(getSnapshot(db, proposal.id)?.bytes, bytes)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
