import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapTextMessage } from '../src/adapters/channel.js'

await test('07.04 maps platform text with identity, conversation and message ID', () => {
  assert.deepEqual(mapTextMessage({ platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: '生成报告' }, '/work'), {
    workspace: '/work', requestId: 'sample-im:msg-3', goal: '生成报告', source: { platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3' },
  })
  assert.throws(() => mapTextMessage({ platform: '', accountId: 'user-1', conversationId: 'chat-2', messageId: 'msg-3', text: 'x' }, '/work'), /INVALID_PLATFORM_MESSAGE/)
})
