import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectMcpServer, registerMcpTools } from '../src/adapters/mcp.js'
import { ToolCatalog } from '../src/tools/catalog.js'

await test('07.22 MCP connects using a credential reference without logging the secret', async () => {
  const logs: string[] = []
  let received = ''
  const client = await connectMcpServer('sample', 'MCP_SAMPLE_TOKEN', credential => {
    received = credential
    return Promise.resolve({ listTools: () => Promise.resolve([]), callTool: () => Promise.resolve({ text: 'ok' }) })
  }, { MCP_SAMPLE_TOKEN: 'private-secret' }, message => { logs.push(message) })
  assert.equal(client.id, 'sample')
  assert.equal(received, 'private-secret')
  assert.doesNotMatch(JSON.stringify(logs), /private-secret/)
  assert.doesNotMatch(JSON.stringify(client), /private-secret/)
})

await test('07.23 same named remote tools retain server-qualified IDs and calls', async () => {
  const catalog = new ToolCatalog()
  const server = (name: string) => ({
    listTools: () => Promise.resolve([{ name: 'echo', parameters: { text: 'string' as const }, write: false }]),
    callTool: (_tool: string, input: Record<string, unknown>) => Promise.resolve(`${name}:${String(input.text)}`),
  })
  const ids = await registerMcpTools(catalog, [{ id: 'alpha', server: server('alpha') }, { id: 'beta', server: server('beta') }])
  assert.deepEqual(ids, ['mcp.alpha.echo', 'mcp.beta.echo'])
  assert.equal(await catalog.execute(ids[0] ?? '', { text: 'hi' }, () => new Set(['read']), 'mcp'), 'alpha:hi')
  assert.equal(await catalog.execute(ids[1] ?? '', { text: 'hi' }, () => new Set(['read']), 'mcp'), 'beta:hi')
})
