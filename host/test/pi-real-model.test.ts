import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { startHost } from '../src/server.js'
import type { ModelConfig } from '../src/config.js'

const provider = process.env.AMP_REAL_MODEL_PROVIDER
const credentialRef = provider === 'openai' ? 'OPENAI_API_KEY' : provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : undefined
const enabled = Boolean(credentialRef && process.env[credentialRef] && process.env.AMP_REAL_MODEL_ID)

await test('05.10 real Pi reads a sample and proposes exact bytes for approval', { skip: enabled ? false : 'Set AMP_REAL_MODEL_PROVIDER, AMP_REAL_MODEL_ID, and its provider API key' }, async () => {
  if (!credentialRef || (provider !== 'openai' && provider !== 'anthropic' && provider !== 'deepseek')) throw new Error('INVALID_MODEL_CONFIG')
  const root = await mkdtemp(join(tmpdir(), 'amp-real-pi-'))
  const work = join(root, 'work')
  const data = join(root, 'data')
  const { mkdir } = await import('node:fs/promises')
  await mkdir(work)
  await mkdir(data)
  await writeFile(join(work, 'source.txt'), 'Amp sample: the project turns approved proposals into exact files.\n')
  const model: ModelConfig = { provider, model: process.env.AMP_REAL_MODEL_ID ?? '', credentialRef, maxTurns: 6 }
  const host = await startHost({ dataDir: data, port: 0, workspaceRoot: work, model })
  try {
    const headers = { 'Content-Type': 'application/json', 'x-amp-workspace': work, 'x-amp-user': 'real-test-owner' }
    const command = async (input: object): Promise<Record<string, unknown>> => {
      const response = await fetch(`${host.url}/commands`, { method: 'POST', headers, body: JSON.stringify({ version: 1, requestId: randomUUID(), ...input }) })
      assert.equal(response.status, 200)
      return await response.json() as Record<string, unknown>
    }
    const created = await command({ command: 'task.create', goal: 'Read source.txt and propose a new summary.txt containing a short factual summary of that exact sample. Use read_file first, then propose_file once. Do not edit source.txt.' })
    const taskId = String(created.taskId)
    const started = await command({ command: 'task.start', taskId })
    assert.equal(started.status, 'waiting')
    const actionId = String(started.actionId)
    const response = await fetch(`${host.url}/actions/${actionId}`, { headers })
    assert.equal(response.status, 200)
    const action = await response.json() as { target: string; proposed: { base64: string } }
    assert.equal(action.target, 'summary.txt')
    const proposed = Buffer.from(action.proposed.base64, 'base64')
    const eventsResponse = await fetch(`${host.url}/tasks/${taskId}/events`, { headers })
    const events = await eventsResponse.json() as { events: { kind: string }[] }
    assert.ok(events.events.some(event => event.kind === 'tool.read'))
    await command({ command: 'action.approve', actionId })
    assert.deepEqual(await readFile(join(work, 'summary.txt')), proposed)
    const runsResponse = await fetch(`${host.url}/tasks/${taskId}/runs`, { headers })
    const runs = await runsResponse.json() as { runs: { modelId: string; inputTokens: number; stopReason: string }[] }
    assert.equal(runs.runs[0]?.modelId, model.model)
    assert.ok((runs.runs[0]?.inputTokens ?? 0) > 0)
    assert.equal(runs.runs[0]?.stopReason, 'approval')
  } finally { await host.close(); await rm(root, { recursive: true, force: true }) }
})
