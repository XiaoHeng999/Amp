import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapTextMessage } from '../src/adapters/channel.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { attachChannelFile, getChannelFile, registerChannelRoute, deliverTaskEvent } from '../src/adapters/channel.js'

await test('07.04 maps platform text with identity, conversation and message ID', () => {
  assert.deepEqual(mapTextMessage({ platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: '生成报告' }, '/work'), {
    workspace: '/work', requestId: 'sample-im:msg-3', goal: '生成报告', source: { platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3' },
  })
  assert.throws(() => mapTextMessage({ platform: '', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: 'x' }, '/work'), /INVALID_PLATFORM_MESSAGE/)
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
