import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRemoteTask, getRemoteEvents } from '../electron/task-client'

test('02.13 Desktop client sends create command and reads Host task ID', async () => {
  let received: unknown
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      received = JSON.parse(Buffer.concat(chunks).toString()) as unknown
      assert.equal(request.headers['x-amp-workspace'], 'default')
      assert.equal(request.headers.authorization, 'Bearer secret')
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ taskId: '11111111-1111-4111-8111-111111111111', version: 1 }))
    })
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing address')
    const result = await createRemoteTask(`http://127.0.0.1:${address.port}`, 'default', 'secret', 'Goal', 'request-1')
    assert.equal(result.taskId, '11111111-1111-4111-8111-111111111111')
    assert.deepEqual(received, { version: 1, command: 'task.create', requestId: 'request-1', goal: 'Goal' })
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => { resolve() }) }) }
}).catch((error: unknown) => { throw error })

test('02.14 Desktop client reads event sequence and text', async () => {
  const server = createServer((_request, response) => { response.end(JSON.stringify({ events: [{ taskId: 't', seq: 1, kind: 'task.created', text: 'Created' }] })) })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing address')
    const events = await getRemoteEvents(`http://127.0.0.1:${address.port}`, 'default', 'secret', 't', 0)
    assert.equal(events.at(-1)?.seq, 1)
    assert.equal(events.at(-1)?.text, 'Created')
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => { resolve() }) }) }
}).catch((error: unknown) => { throw error })
