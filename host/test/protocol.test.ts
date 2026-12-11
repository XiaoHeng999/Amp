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

await test('task query, event and version error fixtures are readable', async () => {
  const fixture = async (name: string): Promise<unknown> => JSON.parse(await readFile(new URL(`../../../contracts/examples/${name}`, import.meta.url), 'utf8')) as unknown
  const query = await fixture('get-task-response.json')
  const events = await fixture('get-events-response.json')
  const error = await fixture('version-error.json')
  assert.ok(typeof query === 'object' && query !== null && 'task' in query)
  assert.ok(typeof events === 'object' && events !== null && 'events' in events)
  assert.deepEqual(error, { code: 'UNSUPPORTED_VERSION' })
})
