import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

await test('02.01 creation fixture carries goal and request ID and returns Task ID', async () => {
  const request: unknown = JSON.parse(await readFile(new URL('../../../contracts/examples/create-request.json', import.meta.url), 'utf8'))
  const response: unknown = JSON.parse(await readFile(new URL('../../../contracts/examples/create-response.json', import.meta.url), 'utf8'))
  assert.ok(typeof request === 'object' && request !== null && 'requestId' in request && 'goal' in request)
  assert.equal(typeof request.requestId, 'string')
  assert.equal(typeof request.goal, 'string')
  assert.ok(typeof response === 'object' && response !== null && 'taskId' in response)
  assert.equal(typeof response.taskId, 'string')
})
