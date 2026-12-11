import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'

await test('02.03-02.07 migration persists tasks and enforces relationships and event sequence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-db-'))
  try {
    let db = openDatabase(dir)
    db.prepare('INSERT INTO tasks (id, workspace, goal, version) VALUES (?, ?, ?, ?)').run('task-1', 'workspace-1', 'Goal', 1)
    db.prepare('INSERT INTO steps (id, task_id, goal) VALUES (?, ?, ?)').run('step-1', 'task-1', 'First step')
    assert.throws(() => db.prepare('INSERT INTO steps (id, task_id, goal) VALUES (?, ?, ?)').run('bad', 'missing', 'Bad step'))
    db.prepare('INSERT INTO runs (id, step_id, reason) VALUES (?, ?, ?)').run('run-1', 'step-1', 'initial')
    db.prepare('INSERT INTO task_events (task_id, seq, kind, text) VALUES (?, ?, ?, ?)').run('task-1', 1, 'created', 'Created')
    db.prepare('INSERT INTO task_events (task_id, seq, kind, text) VALUES (?, ?, ?, ?)').run('task-1', 2, 'updated', 'Updated')
    assert.throws(() => db.prepare('INSERT INTO task_events (task_id, seq, kind, text) VALUES (?, ?, ?, ?)').run('task-1', 2, 'updated', 'Duplicate'))
    db.close()
    db = openDatabase(dir)
    const task = db.prepare('SELECT workspace, goal, version FROM tasks WHERE id = ?').get('task-1')
    assert.equal(task?.workspace, 'workspace-1')
    assert.equal(task.goal, 'Goal')
    assert.equal(task.version, 1)
    assert.equal(db.prepare('SELECT tasks.id AS task_id FROM runs JOIN steps ON steps.id = runs.step_id JOIN tasks ON tasks.id = steps.task_id WHERE runs.id = ?').get('run-1')?.task_id, 'task-1')
    const events = db.prepare('SELECT seq, text FROM task_events WHERE task_id = ? ORDER BY seq').all('task-1')
    assert.deepEqual(events.map(row => [row.seq, row.text]), [[1, 'Created'], [2, 'Updated']])
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
