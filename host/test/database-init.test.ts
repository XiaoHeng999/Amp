import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'

await test('02.03 opens the same migrated database twice', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-migrate-'))
  try {
    const first = openDatabase(dir)
    first.exec('CREATE TABLE persistent_sample (value TEXT NOT NULL)')
    first.exec("INSERT INTO persistent_sample (value) VALUES ('kept')")
    first.close()
    const second = openDatabase(dir)
    assert.equal(second.prepare('SELECT value FROM persistent_sample').get()?.value, 'kept')
    assert.equal(second.prepare('SELECT version FROM schema_migrations').get()?.version, 1)
    second.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
