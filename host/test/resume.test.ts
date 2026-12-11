import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { getWaitingQuestions, startRun, waitForQuestion } from '../src/tasks/resume-service.js'
import { fixedQuestion } from '../src/tasks/fixed-executor.js'

await test('03.01 starts a run with its reason and active state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-resume-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const result = startRun(db, 'one', taskId, 'initial')
    const row = db.prepare('SELECT r.id, r.reason, r.status, s.task_id FROM runs r JOIN steps s ON s.id = r.step_id WHERE r.id = ?').get(result.runId)
    assert.equal(row?.reason, 'initial')
    assert.equal(row.status, 'running')
    assert.equal(row.task_id, taskId)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.02 a step has only one active run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-lease-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    assert.throws(() => startRun(db, 'one', taskId, 'initial'), /TASK_NOT_READY/)
    assert.throws(() => db.prepare('INSERT INTO runs (id, step_id, reason) VALUES (?, ?, ?)').run('other-run', first.stepId, 'race'), /UNIQUE/)
    const count = db.prepare("SELECT COUNT(*) AS count FROM runs WHERE step_id = ? AND status = 'running'").get(first.stepId)
    assert.equal(count?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.03 fixed executor asks the same question on independent runs', () => {
  assert.equal(fixedQuestion('Write report'), fixedQuestion('Write report'))
  assert.match(fixedQuestion('Write report'), /交付内容/)
})

await test('03.04 waiting saves question, checkpoint and transition in one transaction', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-wait-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const run = startRun(db, 'one', taskId, 'initial')
    const waiting = waitForQuestion(db, 'one', run.runId, fixedQuestion('Write report'))
    assert.equal(db.prepare('SELECT status FROM runs WHERE id = ?').get(run.runId)?.status, 'waiting')
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)?.status, 'waiting')
    assert.equal(db.prepare('SELECT checkpoint FROM steps WHERE id = ?').get(run.stepId)?.checkpoint, 'awaiting_reply')
    assert.equal(db.prepare('SELECT step_id FROM questions WHERE id = ?').get(waiting.questionId)?.step_id, run.stepId)
    assert.equal(db.prepare('SELECT kind FROM task_events WHERE task_id = ? ORDER BY seq DESC LIMIT 1').get(taskId)?.kind, 'task.waiting')
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.05 restart finds the same waiting question without a new run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-restart-'))
  try {
    let db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const run = startRun(db, 'one', taskId, 'initial')
    const waiting = waitForQuestion(db, 'one', run.runId, fixedQuestion('Write report'))
    db.close()
    db = openDatabase(dir)
    assert.deepEqual(getWaitingQuestions(db, 'one', taskId).map(question => question.id), [waiting.questionId])
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM runs').get()?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})
