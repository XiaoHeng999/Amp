import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapTextMessage } from '../src/adapters/channel.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { attachChannelFile, getChannelFile } from '../src/adapters/channel.js'

await test('07.04 maps platform text with identity, conversation and message ID', () => {
  assert.deepEqual(mapTextMessage({ platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: '生成报告' }, '/work'), {
    workspace: '/work', requestId: 'sample-im:msg-3', goal: '生成报告', source: { platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3' },
  })
  assert.throws(() => mapTextMessage({ platform: '', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: 'x' }, '/work'), /INVALID_PLATFORM_MESSAGE/)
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
