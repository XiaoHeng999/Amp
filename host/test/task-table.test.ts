import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'

await test('02.04 task fields round trip by primary key', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-tasks-'))
  try {
    const db = openDatabase(dir)
    db.prepare('INSERT INTO tasks (id, workspace, goal, version) VALUES (?, ?, ?, ?)').run('task-1', 'workspace-1', 'Goal', 1)
    const row = db.prepare('SELECT id, workspace, goal, version FROM tasks WHERE id = ?').get('task-1')
    assert.equal(row?.id, 'task-1')
    assert.equal(row.workspace, 'workspace-1')
    assert.equal(row.goal, 'Goal')
    assert.equal(row.version, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
