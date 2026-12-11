import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapTextMessage } from '../src/adapters/channel.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { attachChannelFile, getChannelFile, registerChannelRoute, deliverTaskEvent, getNotification, retryNotification, bindVerifiedAccount, resolveAccount, receiveChannelText, receiveChannelApproval } from '../src/adapters/channel.js'
import { startRun } from '../src/tasks/resume-service.js'
import { proposeAction, getAction } from '../src/tools/actions.js'

await test('07.04 maps platform text with identity, conversation and message ID', () => {
  assert.deepEqual(mapTextMessage({ platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: '生成报告' }, '/work'), {
    workspace: '/work', requestId: 'sample-im:msg-3', goal: '生成报告', source: { platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3' },
  })
  assert.throws(() => mapTextMessage({ platform: '', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: 'x' }, '/work'), /INVALID_PLATFORM_MESSAGE/)
})

await test('07.11 signed IM approval updates action visible to Desktop; other account is denied', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-approval-'))
  const db = openDatabase(root)
  try {
    bindVerifiedAccount(db, 'im', 'owner-platform', 'owner', root, true)
    bindVerifiedAccount(db, 'im', 'other-platform', 'other', root, true)
    const task = createTask(db, root, 'approval', 'write')
    const run = startRun(db, root, task.taskId, 'model')
    const action = proposeAction(db, root, run.runId, 'out.txt', Buffer.from('approved'), 'owner', new Date(Date.now() + 60_000).toISOString())
    const card = (accountId: string): Buffer => Buffer.from(JSON.stringify({ platform: 'im', accountId, messageId: 'click-1', actionId: action.id }))
    const sign = (body: Buffer): string => createHmac('sha256', 'secret').update(body).digest('hex')
    const other = card('other-platform')
    assert.throws(() => receiveChannelApproval(db, other, sign(other), 'secret'), /FORBIDDEN_APPROVER/)
    assert.equal(getAction(db, root, action.id)?.status, 'pending')
    const owner = card('owner-platform')
    assert.equal(receiveChannelApproval(db, owner, sign(owner), 'secret').status, 'completed')
    assert.equal(getAction(db, root, action.id)?.status, 'completed')
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.09 invalid callback cannot create a command', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-callback-'))
  const db = openDatabase(root)
  try {
    bindVerifiedAccount(db, 'im', 'user', 'amp-user', root, true)
    const body = Buffer.from(JSON.stringify({ platform: 'im', accountId: 'user', conversationId: 'chat', messageId: 'm1', text: 'hello' }))
    assert.throws(() => receiveChannelText(db, body, 'bad-signature', 'secret'), /INVALID_CALLBACK/)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, 0)
    const signature = createHmac('sha256', 'secret').update(body).digest('hex')
    assert.ok(receiveChannelText(db, body, signature, 'secret').taskId)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.10 duplicate platform message creates one task across restart', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-dedup-'))
  let db = openDatabase(root)
  try {
    bindVerifiedAccount(db, 'im', 'user', 'amp-user', root, true)
    const body = Buffer.from(JSON.stringify({ platform: 'im', accountId: 'user', conversationId: 'chat', messageId: 'same-id', text: 'hello' }))
    const signature = createHmac('sha256', 'secret').update(body).digest('hex')
    const first = receiveChannelText(db, body, signature, 'secret')
    db.close()
    db = openDatabase(root)
    const second = receiveChannelText(db, body, signature, 'secret')
    assert.equal(second.taskId, first.taskId)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM tasks').get()?.count, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM channel_routes').get()?.count, 1)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.08 verified platform account resolves Amp identity and workspace', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-account-'))
  const db = openDatabase(root)
  try {
    bindVerifiedAccount(db, 'im', 'platform-user', 'amp-user', root, true)
    assert.deepEqual(resolveAccount(db, 'im', 'platform-user'), { userId: 'amp-user', workspace: root })
    assert.throws(() => bindVerifiedAccount(db, 'im', 'other', 'amp-user', root, false), /ACCOUNT_NOT_VERIFIED/)
    assert.equal(resolveAccount(db, 'im', 'other'), null)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.07 failed delivery retries the same notification without running the task', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-retry-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'retry', '任务')
    registerChannelRoute(db, root, task.taskId, { platform: 'im', accountId: 'user', conversationId: 'chat-a', messageId: 'a' })
    let calls = 0
    const sender = (): Promise<void> => { calls += 1; return calls === 1 ? Promise.reject(new Error('offline')) : Promise.resolve() }
    const id = await deliverTaskEvent(db, root, task.taskId, '完成', sender)
    assert.deepEqual(getNotification(db, root, id), { id, taskId: task.taskId, conversationId: 'chat-a', text: '完成', status: 'pending', attempts: 1 })
    await retryNotification(db, root, id, sender)
    assert.deepEqual(getNotification(db, root, id)?.status, 'delivered')
    assert.equal(getNotification(db, root, id)?.attempts, 2)
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM runs WHERE step_id IN (SELECT id FROM steps WHERE task_id = ?)').get(task.taskId)?.count, 0)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.06 task events reach their source conversation only', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-route-'))
  const db = openDatabase(root)
  try {
    const first = createTask(db, root, 'first', '任务一')
    const second = createTask(db, root, 'second', '任务二')
    registerChannelRoute(db, root, first.taskId, { platform: 'im', accountId: 'user', conversationId: 'chat-a', messageId: 'a' })
    registerChannelRoute(db, root, second.taskId, { platform: 'im', accountId: 'user', conversationId: 'chat-b', messageId: 'b' })
    const received: string[] = []
    const sender = (conversationId: string, text: string): Promise<void> => { received.push(`${conversationId}:${text}`); return Promise.resolve() }
    await deliverTaskEvent(db, root, first.taskId, '完成一', sender)
    await deliverTaskEvent(db, root, second.taskId, '完成二', sender)
    assert.deepEqual(received, ['chat-a:完成一', 'chat-b:完成二'])
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.05 Task attachment reference resolves to original bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-channel-file-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'attachment-request', '分析附件')
    const attachment = attachChannelFile(db, root, task.taskId, 'platform-file-1', 'report.txt', Buffer.from('内容\n'))
    assert.equal(attachment.name, 'report.txt')
    assert.deepEqual(getChannelFile(db, root, task.taskId, 'platform-file-1')?.bytes, Buffer.from('内容\n'))
    assert.equal(getChannelFile(db, '/other', task.taskId, 'platform-file-1'), null)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
