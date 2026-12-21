import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ToolCatalog } from '../src/tools/catalog.js'

await test('07.19 stable tool ID resolves to exactly one controlled adapter and schema', () => {
  const catalog = new ToolCatalog()
  const adapter = (input: Record<string, unknown>): Promise<unknown> => Promise.resolve(input.path)
  catalog.register({ id: 'file.read', parameters: { path: 'string' }, execute: adapter })
  assert.equal(catalog.resolve('file.read')?.execute, adapter)
  assert.deepEqual(catalog.resolve('file.read')?.parameters, { path: 'string' })
  assert.throws(() => catalog.register({ id: 'file.read', parameters: {}, execute: adapter }), /DUPLICATE_TOOL_ID/)
})

await test('07.21 revoked permission blocks execution after tool list generation', async () => {
  const catalog = new ToolCatalog()
  let calls = 0
  catalog.register({ id: 'file.write', parameters: { path: 'string' }, permission: 'write', environment: 'local', execute: () => { calls += 1; return Promise.resolve('done') } })
  let permissions = new Set(['write'])
  assert.deepEqual(catalog.listVisible(permissions, 'local').map(tool => tool.id), ['file.write'])
  permissions = new Set()
  await assert.rejects(catalog.execute('file.write', { path: 'out.txt' }, () => permissions, 'local'), /TOOL_FORBIDDEN/)
  assert.equal(calls, 0)
})

await test('07.20 visible tools vary by Run permissions and environment', () => {
  const catalog = new ToolCatalog()
  const execute = (): Promise<unknown> => Promise.resolve('ok')
  catalog.register({ id: 'file.read', parameters: {}, execute, permission: 'read', environment: 'local' })
  catalog.register({ id: 'file.write', parameters: {}, execute, permission: 'write', environment: 'local' })
  catalog.register({ id: 'cloud.read', parameters: {}, execute, permission: 'read', environment: 'cloud' })
  assert.deepEqual(catalog.listVisible(new Set(['read']), 'local').map(tool => tool.id), ['file.read'])
  assert.deepEqual(catalog.listVisible(new Set(['read', 'write']), 'local').map(tool => tool.id), ['file.read', 'file.write'])
  assert.deepEqual(catalog.listVisible(new Set(['read']), 'cloud').map(tool => tool.id), ['cloud.read'])
})

await test('17.02 B3 legacy fields must be own keys and numbers must be finite', async () => {
  const catalog = new ToolCatalog()
  let calls = 0
  catalog.register({ id: 'file.limit', parameters: { limit: 'number' }, execute: () => Promise.resolve(++calls) })
  for (const input of [{ limit: 1, constructor: 'unexpected' }, { limit: Infinity }, {}, { limit: '1' }]) {
    await assert.rejects(catalog.execute('file.limit', input, () => new Set(), 'local'), /INVALID_TOOL_ARGUMENT/)
  }
  assert.equal(calls, 0)
})

await test('17.02 B3 optional and nested arguments validate before execution without coercion', async () => {
  const catalog = new ToolCatalog()
  let calls = 0
  const parameters = {
    type: 'object' as const, additionalProperties: false as const, required: ['path'],
    properties: {
      path: { type: 'string' },
      lines: { type: 'array', items: { type: 'integer', minimum: 1 } },
      format: { type: 'string', enum: ['plain', 'numbered'] },
    }
  }
  const tool = { id: 'file.range', description: 'Read selected lines.', parameters, execute: () => Promise.resolve(++calls) }
  assert.throws(() => catalog.registerSchema({ ...tool, parameters: { ...parameters, typo: true } }), /INVALID_TOOL_SCHEMA/)
  assert.equal(catalog.resolve(tool.id), null)
  catalog.registerSchema(tool)
  parameters.properties.lines.items.minimum = 0
  const run = (input: Record<string, unknown>) => catalog.execute(tool.id, input, () => new Set(), 'local')
  const path = 'config.py'
  for (const input of [{}, { path, extra: true }, { path, lines: [0] }, { path, lines: ['2'] }, { path, format: 'bad' }]) {
    await assert.rejects(run(input), /INVALID_TOOL_ARGUMENT/)
  }
  assert.equal(calls, 0)
  assert.equal(await run({ path }), 1)
  assert.equal(await run({ path, lines: [1, 3], format: 'plain' }), 2)
  catalog.removeByPrefix('file.')
  await assert.rejects(run({ path }), /TOOL_NOT_FOUND/)
})
