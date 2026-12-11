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
