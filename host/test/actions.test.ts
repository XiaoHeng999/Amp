import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { recoverActions } from '../src/tools/recover-actions.js'
import { approveAction, authorizeApproval, claimTarget, expireAction, getAction, preflightAction, previewAction, proposeAction, recordIntent, rejectAction, releaseTarget, writeApprovedAction } from '../src/tools/actions.js'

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

await test('04.19 recovery leaves unexpected third-party content for manual verification', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-verify-'))
  try {
    let db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'original')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('approved'), 'alice', new Date(Date.now() + 60000).toISOString())
    claimTarget(db, action)
    preflightAction(db, dir, action)
    writeApprovedAction(dir, recordIntent(db, dir, action))
    db.close()
    writeFileSync(join(dir, 'source.txt'), 'third-party')
    db = openDatabase(dir)
    recoverActions(db)
    recoverActions(db)
    assert.equal(getAction(db, dir, action.id)?.status, 'verify')
    assert.equal(getAction(db, dir, action.id)?.attemptCount, 1)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'third-party')
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE kind = 'action.verify'").get()?.count, 1)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.18 recovery verifies an already written result without retrying', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-recover-'))
  try {
    let db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('approved'), 'alice', new Date(Date.now() + 60000).toISOString())
    claimTarget(db, action)
    preflightAction(db, dir, action)
    writeApprovedAction(dir, recordIntent(db, dir, action))
    db.close()
    db = openDatabase(dir)
    recoverActions(db)
    recoverActions(db)
    assert.equal(getAction(db, dir, action.id)?.status, 'completed')
    assert.equal(getAction(db, dir, action.id)?.result, 'verified_recovery')
    assert.equal(getAction(db, dir, action.id)?.attemptCount, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE kind = 'action.completed'").get()?.count, 1)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.16 duplicate approval has one success record and one write attempt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-complete-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    assert.equal(approveAction(db, dir, action.id, 'alice').status, 'completed')
    assert.equal(approveAction(db, dir, action.id, 'alice').attemptCount, 1)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE task_id = ? AND kind = 'action.completed'").get(taskId)?.count, 1)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'new')
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.15 execution writes exactly the approved snapshot bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-write-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const bytes = Buffer.from('批准内容\n')
    const action = proposeAction(db, dir, run.runId, 'source.txt', bytes, 'alice', new Date(Date.now() + 60000).toISOString())
    claimTarget(db, action)
    preflightAction(db, dir, action)
    writeApprovedAction(dir, recordIntent(db, dir, action))
    assert.deepEqual(readFileSync(join(dir, 'source.txt')), bytes)
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.14 intent is durable before the file operation and counts one attempt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-intent-'))
  try {
    let db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'old')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    claimTarget(db, action)
    preflightAction(db, dir, action)
    recordIntent(db, dir, action)
    db.close()
    db = openDatabase(dir)
    assert.equal(getAction(db, dir, action.id)?.status, 'intent')
    assert.equal(getAction(db, dir, action.id)?.attemptCount, 1)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'old')
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.13 manual edit before approval conflicts and preserves the edit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-conflict-'))
  try {
    const db = openDatabase(dir)
    writeFileSync(join(dir, 'source.txt'), 'original')
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('approved'), 'alice', new Date(Date.now() + 60000).toISOString())
    writeFileSync(join(dir, 'source.txt'), 'manual')
    claimTarget(db, action)
    assert.throws(() => preflightAction(db, dir, action), /ACTION_CONFLICT/)
    assert.equal(getAction(db, dir, action.id)?.status, 'conflict')
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), 'manual')
    db.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('04.12 two actions targeting the same file cannot hold the execution lock together', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-lock-'))
  try {
    const db = openDatabase(dir)
    const create = (request: string): ReturnType<typeof proposeAction> => {
      const { taskId } = createTask(db, dir, request, 'write file')
      const run = startRun(db, dir, taskId, 'fixture')
      return proposeAction(db, dir, run.runId, 'same.txt', Buffer.from(request), 'alice', new Date(Date.now() + 60000).toISOString())
    }
    const first = create('one')
    const second = create('two')
    claimTarget(db, first)
    assert.throws(() => claimTarget(db, second), /TARGET_BUSY/)
    releaseTarget(db, first)
    claimTarget(db, second)
    releaseTarget(db, second)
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

await test('04.10 approving after expiry returns expired state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-expired-approve-'))
  try {
    const db = openDatabase(dir)
    const { taskId } = createTask(db, dir, 'create', 'write file')
    const run = startRun(db, dir, taskId, 'fixture')
    const action = proposeAction(db, dir, run.runId, 'source.txt', Buffer.from('new'), 'alice', new Date(Date.now() + 60000).toISOString())
    db.prepare('UPDATE actions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), action.id)
    assert.equal(approveAction(db, dir, action.id, 'alice').status, 'expired')
    assert.equal(getAction(db, dir, action.id)?.attemptCount, 0)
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

import {cancelTask} from '../src/tasks/resume-service.js'
await test('15.E07 cancellation settles pending locks but cannot override write intent',t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-cancel-'))
  const db=openDatabase(dir)
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  for(const stage of ['pending','intent','written']) {
    const {taskId}=createTask(db,dir,stage,'write')
    const run=startRun(db,dir,taskId,'fixture')
    const file=stage+'.txt'
    writeFileSync(join(dir,file),'old')
    const action=proposeAction(db,dir,run.runId,file,Buffer.from('new'),'alice',new Date(Date.now()+60000).toISOString())
    claimTarget(db,action)
    preflightAction(db,dir,action)
    if(stage==='pending') {
      cancelTask(db,dir,taskId)
      assert.throws(()=>recordIntent(db,dir,action),/ACTION_NOT_READY/)
      assert.equal(getAction(db,dir,action.id)?.status,'expired')
      assert.equal(db.prepare('SELECT count(*) n FROM target_locks').get()?.n,0)
    } else {
      const intent=recordIntent(db,dir,action)
      if(stage==='written') writeApprovedAction(dir,intent)
      assert.throws(()=>cancelTask(db,dir,taskId),/WRITE_REQUIRES_VERIFICATION/)
      recoverActions(db)
    }
    assert.equal(getAction(db,dir,action.id)?.attemptCount,stage==='pending'?0:1)
    assert.equal(readFileSync(join(dir,file),'utf8'),stage==='written'?'new':'old')
  }
})
