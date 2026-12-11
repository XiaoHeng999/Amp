import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { scheduleTrigger, getTrigger, processOverdueTriggers, wakeScheduledQuestion } from '../src/tasks/scheduler.js'
import { getTaskRuns, replyToQuestion, startRun, waitForQuestion } from '../src/tasks/resume-service.js'

await test('07.12 scheduled trigger retains timezone, instant and reason after restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-schedule-'))
  let db = openDatabase(root)
  try {
    const task = createTask(db, root, 'schedule-task', '计划')
    const trigger = scheduleTrigger(db, root, task.taskId, 'Asia/Shanghai', '2027-01-01T01:00:00.000Z', 'daily review')
    db.close()
    db = openDatabase(root)
    assert.deepEqual(getTrigger(db, root, trigger.id), trigger)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.14 reply and wake consume one waiting question only once', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-wake-race-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'wake-task', '计划')
    const run = startRun(db, root, task.taskId, 'user_start')
    const waiting = waitForQuestion(db, root, run.runId, '确认')
    const trigger = scheduleTrigger(db, root, task.taskId, 'Asia/Shanghai', '2027-01-01T01:00:00.000Z', 'wake', waiting.questionId)
    const resumed = wakeScheduledQuestion(db, root, trigger.id, '2027-01-01T01:00:00.000Z')
    assert.ok(resumed)
    assert.throws(() => replyToQuestion(db, root, 'late-reply', waiting.questionId, 'yes'), /QUESTION_NOT_OPEN/)
    assert.equal(getTaskRuns(db, root, task.taskId).length, 2)
    assert.equal(wakeScheduledQuestion(db, root, trigger.id, '2027-01-01T01:00:00.000Z'), null)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.14 reply wins when it consumes the waiting record first', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-reply-first-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'reply-first', '计划')
    const run = startRun(db, root, task.taskId, 'user_start')
    const waiting = waitForQuestion(db, root, run.runId, '确认')
    const trigger = scheduleTrigger(db, root, task.taskId, 'Asia/Shanghai', '2027-01-01T01:00:00.000Z', 'wake', waiting.questionId)
    replyToQuestion(db, root, 'answer', waiting.questionId, 'yes')
    assert.equal(wakeScheduledQuestion(db, root, trigger.id, '2027-01-01T01:00:00.000Z'), null)
    assert.deepEqual([getTrigger(db, root, trigger.id)?.status, getTrigger(db, root, trigger.id)?.outcome], ['skipped', 'waiting_record_consumed'])
    assert.equal(getTaskRuns(db, root, task.taskId).length, 2)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.13 overdue trigger records one skip reason on restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-overdue-'))
  let db = openDatabase(root)
  try {
    const task = createTask(db, root, 'overdue-task', '计划')
    const trigger = scheduleTrigger(db, root, task.taskId, 'Asia/Shanghai', '2027-01-01T01:00:00.000Z', 'daily review')
    db.close()
    db = openDatabase(root)
    assert.equal(processOverdueTriggers(db, '2027-01-02T01:00:00.000Z'), 1)
    assert.equal(processOverdueTriggers(db, '2027-01-02T01:00:00.000Z'), 0)
    assert.deepEqual([getTrigger(db, root, trigger.id)?.status, getTrigger(db, root, trigger.id)?.outcome], ['skipped', 'missed_during_shutdown'])
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
