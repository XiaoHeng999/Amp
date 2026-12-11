import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectMcpServer } from '../src/adapters/mcp.js'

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
