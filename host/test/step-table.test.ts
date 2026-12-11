import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'

await test('02.05 a step requires an existing task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-steps-'))
  try {
    const db = openDatabase(dir)
    assert.throws(() => db.prepare('INSERT INTO steps (id, task_id, goal) VALUES (?, ?, ?)').run('step-1', 'missing', 'Goal'), /FOREIGN KEY/)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
