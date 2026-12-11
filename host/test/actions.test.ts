import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { authorizeApproval, expireAction, getAction, previewAction, proposeAction, rejectAction } from '../src/tools/actions.js'

await test('04.06 action binds target and exact original and proposed snapshots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-action-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new\n'), 'alice', new Date(Date.now() + 60000).toISOString())
    const found = getAction(db, dir, action.id)
    assert.equal(found?.target, 'source.txt')
    assert.deepEqual(found?.original.bytes, Buffer.from('old'))
    assert.deepEqual(found?.proposed.bytes, Buffer.from('new\n'))
    assert.equal(found?.original.id, action.original.id)
    assert.equal(found?.proposed.id, action.proposed.id)
    assert.equal(getAction(db, 'other', action.id), null)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.11 another actor cannot approve an action', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-actor-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    assert.throws(() => authorizeApproval(db, dir, action.id, 'bob'), /FORBIDDEN_APPROVER/)
    assert.equal(getAction(db, dir, action.id)?.status, 'pending')
    assert.equal(authorizeApproval(db, dir, action.id, 'alice').id, action.id)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.10 expired approval is terminal and cannot be executed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-expire-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    assert.equal(expireAction(db, dir, action.id, Date.parse(action.expiresAt) + 1).status, 'expired')
    assert.throws(() => expireAction(db, dir, action.id), /ACTION_NOT_PENDING/)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.09 rejection records a terminal action and preserves target bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-reject-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    assert.equal(rejectAction(db, dir, action.id, 'alice').status, 'rejected')
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'old')
    assert.throws(() => rejectAction(db, dir, action.id, 'alice'), /ACTION_NOT_PENDING/)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.08 preview remains tied to immutable action snapshots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-preview-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old\n')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new\n'), 'alice', new Date(Date.now() + 60000).toISOString())
    const before = previewAction(action)
    writeFileSync(join(dir, 'source.txt'), 'other\n')
    const after = getAction(db, dir, action.id)
    assert.ok(after)
    assert.equal(previewAction(after), before)
    assert.match(before, /-old\n\+new/)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.07 pending event has readable inputs and leaves target unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pending-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    assert.equal(db.prepare('SELECT kind FROM task_events WHERE task_id = ? ORDER BY seq DESC LIMIT 1').get(taskId)?.kind, 'action.pending')
    assert.ok(getAction(db, dir, action.id)?.original)
    assert.ok(getAction(db, dir, action.id)?.proposed)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'old')
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
