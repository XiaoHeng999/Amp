import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectMcpServer, registerMcpTools, refreshMcpTools, type McpConnection } from '../src/adapters/mcp.js'
import { ToolCatalog } from '../src/tools/catalog.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { invokeMcpTool, approveMcpAction } from '../src/adapters/mcp.js'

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

await test('07.26 reconnect refreshes definitions and invalidates old action arguments', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-mcp-refresh-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'mcp-refresh', '更新')
    const run = startRun(db, root, task.taskId, 'mcp')
    const catalog = new ToolCatalog()
    let calls = 0
    const connection: McpConnection = { id: 'server', server: {
      listTools: () => Promise.resolve([{ name: 'update', parameters: { old: 'string' as const }, write: true }]),
      callTool: () => { calls += 1; return Promise.resolve('done') },
    } }
    await registerMcpTools(catalog, [connection])
    const permissions = (): ReadonlySet<string> => new Set(['write'])
    const proposal = await invokeMcpTool(db, catalog, root, task.taskId, run.runId, 'mcp.server.update', { old: 'value' }, 'owner', permissions)
    if (proposal.status !== 'pending') throw new Error('MISSING_PROPOSAL')
    connection.server.listTools = () => Promise.resolve([{ name: 'update', parameters: { replacement: 'string' as const }, write: true }])
    await refreshMcpTools(catalog, connection)
    await assert.rejects(approveMcpAction(db, catalog, root, proposal.actionId, 'owner', permissions), /INVALID_TOOL_ARGUMENT|MCP_SCHEMA_CHANGED/)
    assert.equal(calls, 0)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.24 read calls are traced and write calls require approval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-mcp-gateway-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'mcp-task', '调用远端工具')
    const run = startRun(db, root, task.taskId, 'mcp')
    const catalog = new ToolCatalog()
    let writes = 0
    catalog.register({ id: 'mcp.server.read', parameters: {}, permission: 'read', environment: 'mcp', execute: () => Promise.resolve('data') })
    catalog.register({ id: 'mcp.server.write', parameters: {}, permission: 'write', environment: 'mcp', execute: () => { writes += 1; return Promise.resolve('written') } })
    const permissions = (): ReadonlySet<string> => new Set(['read', 'write'])
    assert.deepEqual(await invokeMcpTool(db, catalog, root, task.taskId, run.runId, 'mcp.server.read', {}, 'owner', permissions), { status: 'completed', result: 'data' })
    const proposal = await invokeMcpTool(db, catalog, root, task.taskId, run.runId, 'mcp.server.write', {}, 'owner', permissions)
    assert.equal(proposal.status, 'pending')
    assert.equal(writes, 0)
    assert.equal(getEvents(db, root, task.taskId, 0)?.some(event => event.kind === 'mcp.read'), true)
    if (proposal.status !== 'pending') throw new Error('MISSING_PROPOSAL')
    assert.equal(await approveMcpAction(db, catalog, root, proposal.actionId, 'owner', permissions), 'written')
    assert.equal(writes, 1)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})

await test('07.25 timed out remote write ends waiting and leaves verifiable status', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-mcp-timeout-'))
  const db = openDatabase(root)
  try {
    const task = createTask(db, root, 'mcp-timeout', '写入')
    const run = startRun(db, root, task.taskId, 'mcp')
    const catalog = new ToolCatalog()
    catalog.register({ id: 'mcp.server.slow', parameters: {}, permission: 'write', environment: 'mcp', execute: () => new Promise(resolve => { setTimeout(() => resolve('late'), 100) }) })
    const permissions = (): ReadonlySet<string> => new Set(['write'])
    const proposal = await invokeMcpTool(db, catalog, root, task.taskId, run.runId, 'mcp.server.slow', {}, 'owner', permissions)
    if (proposal.status !== 'pending') throw new Error('MISSING_PROPOSAL')
    await assert.rejects(approveMcpAction(db, catalog, root, proposal.actionId, 'owner', permissions, 5), /MCP_TIMEOUT/)
    assert.equal(db.prepare('SELECT status FROM mcp_actions WHERE id = ?').get(proposal.actionId)?.status, 'verify')
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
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

import { mcpModelName } from '../src/adapters/mcp.js'

await test('17.11a validate all definitions before replacing a server and block raw catalog writes', async ()=>{
  const catalog=new ToolCatalog()
  let calls=0
  const connection:McpConnection={id:'alpha-1',server:{
    listTools:()=>Promise.resolve([{name:'save_doc',parameters:{doc:'string' as const},write:true}]),
    callTool:()=>Promise.resolve(++calls),
  }}
  const id='mcp.alpha-1.save_doc'
  assert.equal(mcpModelName(id),'mcp_alpha-1_save_doc')
  assert.throws(()=>mcpModelName('mcp.a_b.c'),/INVALID_MCP_TOOL_NAME/)
  await registerMcpTools(catalog,[connection])
  const original=catalog.resolve(id)
  await assert.rejects(catalog.execute(id,{doc:'x'},()=>new Set(['write']),'mcp'),/MCP_APPROVAL_REQUIRED/)
  connection.server.listTools=()=>Promise.resolve([
    {name:'new',parameters:{},write:false},{name:'bad',parameters:{prototype:'string' as const},write:true},
  ])
  await assert.rejects(refreshMcpTools(catalog,connection),/INVALID_MCP_DEFINITION/)
  assert.equal(catalog.resolve(id),original)
  assert.equal(catalog.resolve('mcp.alpha-1.new'),null)
  assert.equal(calls,0)
})
