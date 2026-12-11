import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { cancelTask, failRun, finishRun, getWaitingQuestions, recoverInterruptedRuns, replyToQuestion, startRun, waitForQuestion } from '../src/tasks/resume-service.js'
import { fixedQuestion } from '../src/tasks/fixed-executor.js'
import { startHost } from '../src/server.js'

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

await test('03.06 a reply consumes the question and starts a second run on the same task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-reply-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    const { questionId } = waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report'))
    const second = replyToQuestion(db, 'one', 'reply-1', questionId, '交付内容：正文')
    assert.equal(second.taskId, taskId)
    assert.notEqual(second.runId, first.runId)
    assert.equal(db.prepare('SELECT status FROM questions WHERE id = ?').get(questionId)?.status, 'consumed')
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM runs WHERE step_id = ?').get(first.stepId)?.count, 2)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.06 command API starts, queries and replies to a waiting task', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-reply-api-'))
  const host = await startHost({ dataDir: dir, port: 0 })
  const command = async (body: object): Promise<Response> => fetch(`${host.url}/commands`, { method: 'POST', headers: { 'x-amp-workspace': 'one', 'content-type': 'application/json' }, body: JSON.stringify({ version: 1, ...body }) })
  try {
    const created: unknown = await (await command({ command: 'task.create', requestId: 'create', goal: 'Write report' })).json()
    assert.ok(typeof created === 'object' && created !== null && 'taskId' in created && typeof created.taskId === 'string')
    const started: unknown = await (await command({ command: 'task.start', requestId: 'start', taskId: created.taskId })).json()
    assert.ok(typeof started === 'object' && started !== null && 'questionId' in started && typeof started.questionId === 'string')
    const query = await fetch(`${host.url}/tasks/${created.taskId}/questions`, { headers: { 'x-amp-workspace': 'one' } })
    assert.equal(query.status, 200)
    const replied = await command({ command: 'task.reply', requestId: 'reply', questionId: started.questionId, answer: '交付内容：正文' })
    assert.equal(replied.status, 200)
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }) }
})

await test('03.07 duplicate reply returns the same receipt and creates one followup run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-reply-dup-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    const { questionId } = waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report'))
    const answer = '交付内容：正文'
    const reply = replyToQuestion(db, 'one', 'reply-1', questionId, answer)
    assert.deepEqual(replyToQuestion(db, 'one', 'reply-1', questionId, answer), reply)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM runs WHERE step_id = ?').get(first.stepId)?.count, 2)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.08 a new request cannot consume an old question or change task version', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-reply-late-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    const { questionId } = waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report'))
    replyToQuestion(db, 'one', 'reply-1', questionId, '交付内容：正文')
    const before = db.prepare('SELECT version FROM tasks WHERE id = ?').get(taskId)?.version
    assert.throws(() => replyToQuestion(db, 'one', 'reply-2', questionId, '交付内容：其他'), /QUESTION_NOT_OPEN/)
    assert.equal(db.prepare('SELECT version FROM tasks WHERE id = ?').get(taskId)?.version, before)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM runs').get()?.count, 2)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.09 step completes only when the required output is present', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-accept-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    const { questionId } = waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report'))
    const invalid = replyToQuestion(db, 'one', 'reply-1', questionId, '没有正文')
    assert.equal(finishRun(db, 'one', invalid.runId).status, 'waiting')
    assert.equal(db.prepare('SELECT status FROM steps WHERE id = ?').get(first.stepId)?.status, 'waiting')
    const nextQuestion = getWaitingQuestions(db, 'one', taskId)[0]
    assert.ok(nextQuestion)
    const valid = replyToQuestion(db, 'one', 'reply-2', nextQuestion.id, '交付内容：正文')
    assert.equal(finishRun(db, 'one', valid.runId).status, 'completed')
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)?.status, 'completed')
    assert.equal(db.prepare('SELECT output FROM steps WHERE id = ?').get(first.stepId)?.output, '交付内容：正文')
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.10 cancellation persists and rejects a late run result', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-cancel-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    cancelTask(db, 'one', taskId)
    assert.equal(db.prepare('SELECT status FROM runs WHERE id = ?').get(first.runId)?.status, 'cancelled')
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(taskId)?.status, 'cancelled')
    assert.throws(() => waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report')), /RUN_NOT_ACTIVE/)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.11 executor failure leaves a queryable run and reason', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-fail-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'fixture:fail')
    const run = startRun(db, 'one', taskId, 'initial')
    failRun(db, 'one', run.runId, 'FIXED_EXECUTOR_FAILURE')
    const failed = db.prepare('SELECT status, result FROM runs WHERE id = ?').get(run.runId)
    assert.equal(failed?.status, 'failed')
    assert.equal(failed.result, 'FIXED_EXECUTOR_FAILURE')
    assert.equal(db.prepare('SELECT kind FROM task_events WHERE task_id = ? ORDER BY seq DESC LIMIT 1').get(taskId)?.kind, 'run.failed')
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03.12 restart resumes the confirmed checkpoint without duplicating completed steps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-checkpoint-'))
  try {
    let db = openDatabase(dir)
    const { taskId } = createTask(db, 'one', 'create-1', 'Write report')
    const first = startRun(db, 'one', taskId, 'initial')
    const { questionId } = waitForQuestion(db, 'one', first.runId, fixedQuestion('Write report'))
    const second = replyToQuestion(db, 'one', 'reply-1', questionId, '交付内容：正文')
    db.close()
    db = openDatabase(dir)
    recoverInterruptedRuns(db)
    recoverInterruptedRuns(db)
    assert.equal(db.prepare('SELECT status FROM runs WHERE id = ?').get(second.runId)?.status, 'completed')
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM steps WHERE task_id = ? AND status = 'completed'").get(taskId)?.count, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE task_id = ? AND kind = 'task.completed'").get(taskId)?.count, 1)
    db.close()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

await test('03 end-to-end HTTP flow survives restart and records exactly two runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'amp-resume-http-'))
  let host = await startHost({ dataDir: dir, port: 0 })
  const command = async (body: object): Promise<{ status: number; data: unknown }> => {
    const response = await fetch(`${host.url}/commands`, { method: 'POST', headers: { 'x-amp-workspace': 'one', 'content-type': 'application/json' }, body: JSON.stringify({ version: 1, ...body }) })
    return { status: response.status, data: await response.json() as unknown }
  }
  const query = async (path: string): Promise<unknown> => {
    const response = await fetch(`${host.url}${path}`, { headers: { 'x-amp-workspace': 'one' } })
    assert.equal(response.status, 200)
    return response.json() as Promise<unknown>
  }
  try {
    const created = (await command({ command: 'task.create', requestId: 'create', goal: 'Write report' })).data
    assert.ok(typeof created === 'object' && created !== null && 'taskId' in created && typeof created.taskId === 'string')
    const taskId = created.taskId
    const started = (await command({ command: 'task.start', requestId: 'start', taskId })).data
    assert.ok(typeof started === 'object' && started !== null && 'questionId' in started && typeof started.questionId === 'string')
    const questionId = started.questionId
    await host.close()
    host = await startHost({ dataDir: dir, port: 0 })
    const questions = await query(`/tasks/${taskId}/questions`)
    assert.ok(typeof questions === 'object' && questions !== null && 'questions' in questions && Array.isArray(questions.questions))
    assert.equal(questions.questions.length, 1)
    const body = { command: 'task.reply', requestId: 'reply', questionId, answer: '交付内容：正文' }
    const firstReply = await command(body)
    const duplicate = await command(body)
    assert.deepEqual(duplicate, firstReply)
    assert.equal((await command({ ...body, requestId: 'late' })).status, 409)
    const runs = await query(`/tasks/${taskId}/runs`)
    assert.ok(typeof runs === 'object' && runs !== null && 'runs' in runs && Array.isArray(runs.runs))
    assert.equal(runs.runs.length, 2)
    const task = await query(`/tasks/${taskId}`)
    assert.ok(typeof task === 'object' && task !== null && 'task' in task && typeof task.task === 'object' && task.task !== null && 'status' in task.task)
    assert.equal(task.task.status, 'completed')
    const events = await query(`/tasks/${taskId}/events?after=0`)
    assert.ok(typeof events === 'object' && events !== null && 'events' in events && Array.isArray(events.events))
    assert.equal(events.events.length, 5)
  } finally { await host.close(); await rm(dir, { recursive: true, force: true }) }
})
