import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { bindVerifiedAccount, receiveChannelText } from '../src/adapters/channel.js'
import { startRun } from '../src/tasks/resume-service.js'
import { ToolCatalog } from '../src/tools/catalog.js'
import { registerMcpTools, invokeMcpTool } from '../src/adapters/mcp.js'
import { DomainCatalog, enableTaskPackages, executeTaskTool } from '../src/domains/domain-packages.js'
import { approveAction, proposeAction } from '../src/tools/actions.js'
import { listArtifacts } from '../src/storage/artifacts.js'
import { buildModelContext } from '../src/tasks/model-context.js'

await test('07 handoff: one Task keeps platform input, tool call and artifact references', async () => {
  const root = mkdtempSync(join(tmpdir(), 'amp-extension-flow-'))
  const db = openDatabase(root)
  try {
    bindVerifiedAccount(db, 'sample-im', 'user-1', 'owner', root, true)
    const platformInput = { platform: 'sample-im', accountId: 'user-1', conversationId: 'chat-1', messageId: 'message-1', text: '生成图和报告' }
    const body = Buffer.from(JSON.stringify(platformInput))
    const signature = createHmac('sha256', 'fixture-secret').update(body).digest('hex')
    const task = receiveChannelText(db, body, signature, 'fixture-secret')
    const run = startRun(db, root, task.taskId, 'channel')
    const tools = new ToolCatalog()
    await registerMcpTools(tools, [{ id: 'sample', server: {
      listTools: () => Promise.resolve([{ name: 'read', parameters: { topic: 'string' }, write: false }]),
      callTool: (_name, input) => Promise.resolve(`source:${String(input.topic)}`),
    } }])
    tools.register({ id: 'diagram.draw', parameters: {}, permission: 'read', environment: 'local', execute: () => Promise.resolve('diagram') })
    tools.register({ id: 'report.compose', parameters: {}, permission: 'read', environment: 'local', execute: () => Promise.resolve('report') })
    const toolCall = { id: 'mcp.sample.read', input: { topic: 'sample' } }
    const read = await invokeMcpTool(db, tools, root, task.taskId, run.runId, toolCall.id, toolCall.input, 'owner', () => new Set(['read']))
    assert.deepEqual(read, { status: 'completed', result: 'source:sample' })
    const domains = new DomainCatalog(tools)
    domains.register({ name: 'diagram', tools: ['diagram.draw'], previewers: ['svg'], validators: [], skills: [], requires: [] })
    domains.register({ name: 'report', tools: ['report.compose'], previewers: ['text'], validators: [], skills: [], requires: [] })
    const permissions = (): ReadonlySet<string> => new Set(['read'])
    enableTaskPackages(db, domains, tools, root, task.taskId, ['diagram', 'report'], permissions, 'local')
    assert.equal(await executeTaskTool(db, domains, tools, root, task.taskId, 'diagram.draw', {}, permissions, 'local'), 'diagram')
    assert.equal(await executeTaskTool(db, domains, tools, root, task.taskId, 'report.compose', {}, permissions, 'local'), 'report')
    const action = proposeAction(db, root, run.runId, 'result.txt', Buffer.from('source:sample\n'), 'owner', new Date(Date.now() + 60_000).toISOString())
    approveAction(db, root, action.id, 'owner')
    const artifact = listArtifacts(db, task.taskId)[0]
    assert.ok(artifact)
    const next = startRun(db, root, task.taskId, 'next-day')
    assert.match(buildModelContext(db, root, next.runId), new RegExp(artifact.id))
    const evidence = {
      platformInput, taskId: task.taskId, runId: run.runId, toolCall, toolResult: read,
      packages: ['diagram', 'report'], actionId: action.id,
      artifact: { id: artifact.id, version: artifact.version, target: artifact.target, actualDigest: artifact.actualId },
    }
    const output = process.env.AMP_EXTENSION_EVIDENCE_PATH
    if (output) writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`)
  } finally { db.close(); rmSync(root, { recursive: true, force: true }) }
})
