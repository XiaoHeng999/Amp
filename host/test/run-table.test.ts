import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'

await test('02.06 run links to step and task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-runs-'))
  try {
    const db = openDatabase(dir)
    db.prepare('INSERT INTO tasks (id, workspace, goal, version) VALUES (?, ?, ?, ?)').run('task-1', 'workspace', 'Goal', 1)
    db.prepare('INSERT INTO steps (id, task_id, goal) VALUES (?, ?, ?)').run('step-1', 'task-1', 'Step')
    db.prepare('INSERT INTO runs (id, step_id, reason) VALUES (?, ?, ?)').run('run-1', 'step-1', 'initial')
    const row = db.prepare('SELECT tasks.id AS task_id, steps.id AS step_id, runs.reason FROM runs JOIN steps ON runs.step_id = steps.id JOIN tasks ON steps.task_id = tasks.id WHERE runs.id = ?').get('run-1')
    assert.equal(row?.task_id, 'task-1')
    assert.equal(row.step_id, 'step-1')
    assert.equal(row.reason, 'initial')
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
