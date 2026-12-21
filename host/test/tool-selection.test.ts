import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectRunTools } from '../src/tools/selection.js'
import { defaultRunPermissions } from '../src/tools/dispatcher.js'

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { runPi } from '../src/pi-runner.js'

await test('17.05a ordinary, plan and checked requests expose only their authorized phase', () => {
  const all = defaultRunPermissions()
  assert.deepEqual(selectRunTools(false, undefined, all).names, ['read_file', 'propose_file'])
  assert.deepEqual(selectRunTools(true, undefined, all).names, ['read_file', 'propose_file', 'ask_user'])
  for (const planned of [false, true]) {
    assert.deepEqual(selectRunTools(planned, ['a','b'], all).names, ['read_file'])
    assert.deepEqual(selectRunTools(planned, [], all).names, ['propose_file'])
    assert.deepEqual(selectRunTools(planned, [], new Set(['workspace.read'])).names, [])
    assert.deepEqual(selectRunTools(planned, ['a'], new Set(['workspace.propose'])).names, [])
  }
  assert.deepEqual(selectRunTools(false, undefined, new Set(['interaction.ask'])).names, [])
  assert.deepEqual(selectRunTools(true, undefined, new Set(['interaction.ask'])).names, ['ask_user'])
})

type Call = 'read_file' | 'propose_file'
async function exercise(batches: Call[][], permissions: Set<string>, checked = false, change: (turn: number) => void = () => undefined) {
  const dir = mkdtempSync(join(tmpdir(), 'amp-selection-'))
  const db = openDatabase(dir)
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  try {
    writeFileSync(join(dir, 'in.txt'), 'source')
    const { taskId } = createTask(db, dir, 'selection', 'produce answer')
    const { runId } = startRun(db, dir, taskId, 'model')
    const offered: string[][] = []
    const streamFn: StreamFn = (model, context) => {
      const index = offered.length
      offered.push(context.messages.flatMap(m => m.role === 'system' ? m.toolsAdded?.map(t => t.name) ?? [] : []))
      change(index)
      const content = (batches[index] ?? []).map((name, i) => ({
        type: 'toolCall' as const, name, id: index + '-' + i,
        arguments: name === 'read_file' ? { path: 'in.txt' } : { path: 'out.txt', content: 'answer' },
      }))
      const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
      const message = { role: 'assistant' as const, content, api: model.api, provider: model.provider, model: model.id,
        usage, stopReason: 'toolUse' as const, timestamp: Date.now() }
      const stream = createAssistantMessageEventStream()
      stream.push({ type: 'start', partial: { ...message, content: [] } })
      stream.push({ type: 'done', message, reason: 'toolUse' })
      return stream
    }
    const result = await runPi(db, dir, taskId, runId, 'owner',
      { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: batches.length },
      streamFn, undefined, checked ? { target: 'out.txt', inputs: ['in.txt'], maxAttempts: 1,
        check: () => Promise.resolve({ passed: true }) } : undefined, () => permissions)
    const events = getEvents(db, dir, taskId, 0) ?? []
    return { result, offered, dispatches: events.filter(e => e.kind === 'tool.dispatched').length,
      approvals: events.filter(e => e.kind === 'action.pending').length }
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  }
}

await test('17.05a refresh permissions every request and stop before calling a model with no permitted tool', async () => {
  const permissions = new Set(defaultRunPermissions())
  const run = await exercise([['read_file'], ['read_file']], permissions, false, () => { permissions.delete('workspace.propose') })
  assert.deepEqual(run.offered, [['read_file', 'propose_file'], ['read_file']])
  const blocked = await exercise([['read_file']], new Set(['workspace.propose']), true)
  assert.deepEqual(blocked.offered, [])
  assert.equal(blocked.result.reason, 'NO_AVAILABLE_TOOLS')
  assert.equal(blocked.dispatches, 0)
})
