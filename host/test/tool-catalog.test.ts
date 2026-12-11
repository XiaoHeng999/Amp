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
