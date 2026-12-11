import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { finishRun, replyToQuestion, startRun, waitForQuestion } from '../src/tasks/resume-service.js'
import { buildModelContext } from '../src/tasks/model-context.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import { listArtifacts } from '../src/storage/artifacts.js'

await test('05.03 model context includes step goal and confirmed checkpoint', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-context-'))
  const db = openDatabase(dir)
  try {
    const task = createTask(db, dir, 'context-1', '写一份说明')
    const run = startRun(db, dir, task.taskId, 'model')
    db.prepare("UPDATE steps SET checkpoint = 'source_read', output = '已确认样例内容' WHERE id = ?").run(run.stepId)
    const context = buildModelContext(db, dir, run.runId)
    assert.match(context, /本步骤目标：写一份说明/)
    assert.match(context, /检查点：source_read/)
    assert.match(context, /已确认样例内容/)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('07.15 new process context includes confirmed answer and exact artifact version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-cross-day-'))
  let db = openDatabase(dir)
  try {
    const task = createTask(db, dir, 'cross-day', '完成交付')
    const first = startRun(db, dir, task.taskId, 'day-one')
    const question = waitForQuestion(db, dir, first.runId, '确认内容')
    const reply = replyToQuestion(db, dir, 'confirmed', question.questionId, '交付内容：用户确认版本 A')
    finishRun(db, dir, reply.runId)
    const second = startRun(db, dir, task.taskId, 'day-two')
    const action = proposeAction(db, dir, second.runId, 'result.txt', Buffer.from('version A'), 'owner', new Date(Date.now() + 60_000).toISOString())
    approveAction(db, dir, action.id, 'owner')
    const artifact = listArtifacts(db, task.taskId)[0]
    assert.ok(artifact)
    db.close()
    db = openDatabase(dir)
    const next = startRun(db, dir, task.taskId, 'day-three')
    const context = buildModelContext(db, dir, next.runId)
    assert.match(context, /用户确认版本 A/)
    assert.match(context, new RegExp(`成果版本 ${artifact.version}：${artifact.id}`))
    assert.match(context, new RegExp(artifact.actualId))
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
