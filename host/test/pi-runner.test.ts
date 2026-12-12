import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun, getTaskRuns, cancelTask } from '../src/tasks/resume-service.js'
import { runPi } from '../src/pi-runner.js'
import { approveAction, getAction } from '../src/tools/actions.js'

const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

await test('05.06 Pi releases Run after durable proposal and approval works after reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-run-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  let db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), '原内容\n')
    const task = createTask(db, dir, 'pi-run-1', '读取 source.txt 然后提出写入 notes.txt')
    const run = startRun(db, dir, task.taskId, 'model')
    let calls = 0
    const fake: StreamFn = (model) => {
      calls += 1
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant' as const, content: [calls === 1
        ? { type: 'toolCall' as const, id: 'read-1', name: 'read_file', arguments: { path: 'source.txt' } }
        : { type: 'toolCall' as const, id: 'write-1', name: 'propose_file', arguments: { path: 'notes.txt', content: '说明：原内容\n' } }],
      api: model.api, provider: model.provider, model: model.id, usage, stopReason: 'toolUse' as const, timestamp: Date.now() }
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: { ...message, content: [] } })
        if (calls === 1) {
          stream.push({ type: 'text_delta', contentIndex: 0, delta: '读', partial: { ...message, content: [{ type: 'text' as const, text: '读' }] } })
          stream.push({ type: 'text_delta', contentIndex: 0, delta: '取', partial: { ...message, content: [{ type: 'text' as const, text: '读取' }] } })
        }
        stream.push({ type: 'done', reason: 'toolUse', message })
      })
      return stream
    }
    const result = await runPi(db, dir, task.taskId, run.runId, 'owner', { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 3 }, fake)
    assert.equal(result.status, 'waiting')
    assert.deepEqual(getTaskRuns(db, dir, task.taskId).map(item => [item.modelProvider, item.modelId, item.inputTokens, item.outputTokens, item.stopReason]), [['openai', 'gpt-4.1-mini', 20, 10, 'approval']])
    assert.equal(calls, 2)
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), '原内容\n')
    assert.equal(getEvents(db, dir, task.taskId, 0)?.some(event => event.kind === 'tool.read'), true)
    assert.equal(getEvents(db, dir, task.taskId, 0)?.filter(event => event.kind === 'model.text.delta').map(event => event.text).join(''), '读取')
    db.close()
    db = openDatabase(dir)
    assert.equal(getAction(db, dir, result.actionId ?? '')?.status, 'pending')
    approveAction(db, dir, result.actionId ?? '', 'owner')
    assert.equal(readFileSync(join(dir, 'notes.txt'), 'utf8'), '说明：原内容\n')
  } finally {
    db.close()
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

await test('05.08 model failure becomes a queryable Run failure without leaking provider details', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-error-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  const db = openDatabase(dir)
  try {
    const task = createTask(db, dir, 'pi-error-1', '写说明')
    const run = startRun(db, dir, task.taskId, 'model')
    const fake: StreamFn = model => {
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant' as const, content: [], api: model.api, provider: model.provider, model: model.id, usage, stopReason: 'error' as const, errorMessage: 'private provider failure', timestamp: Date.now() }
      queueMicrotask(() => { stream.push({ type: 'start', partial: message }); stream.push({ type: 'error', reason: 'error', error: message }) })
      return stream
    }
    assert.deepEqual(await runPi(db, dir, task.taskId, run.runId, 'owner', { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 2 }, fake), { status: 'failed', reason: 'MODEL_ERROR' })
    const failure = getEvents(db, dir, task.taskId, 0)?.find(event => event.kind === 'run.failed')
    assert.match(failure?.text ?? '', /MODEL_ERROR/)
    assert.doesNotMatch(failure?.text ?? '', /private provider failure/)
  } finally {
    db.close()
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

await test('05.02 exhausted budget prevents another provider request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-budget-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), 'sample')
    const task = createTask(db, dir, 'pi-budget-1', '读后提案')
    const run = startRun(db, dir, task.taskId, 'model')
    let calls = 0
    const fake: StreamFn = model => {
      calls += 1
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant' as const, content: [{ type: 'toolCall' as const, id: 'read-only', name: 'read_file', arguments: { path: 'source.txt' } }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: 'toolUse' as const, timestamp: Date.now() }
      queueMicrotask(() => { stream.push({ type: 'start', partial: { ...message, content: [] } }); stream.push({ type: 'done', reason: 'toolUse', message }) })
      return stream
    }
    assert.deepEqual(await runPi(db, dir, task.taskId, run.runId, 'owner', { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 1 }, fake), { status: 'failed', reason: 'budget_exhausted' })
    assert.equal(calls, 1)
    assert.equal(getTaskRuns(db, dir, task.taskId)[0]?.stopReason, 'budget_exhausted')
  } finally {
    db.close()
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

await test('07.03 switches provider with the confirmed tool transcript intact', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-switch-'))
  const oldOpenai = process.env.OPENAI_API_KEY
  const oldAnthropic = process.env.ANTHROPIC_API_KEY
  process.env.OPENAI_API_KEY = 'first-key'
  process.env.ANTHROPIC_API_KEY = 'second-key'
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), 'source')
    const task = createTask(db, dir, 'switch-1', '读取文件后提案')
    const run = startRun(db, dir, task.taskId, 'model')
    let reads = 0
    let fallbackSawResult = false
    const fake: StreamFn = (model, context) => {
      const stream = createAssistantMessageEventStream()
      const response = model.provider === 'anthropic'
        ? { content: [{ type: 'toolCall' as const, id: 'write-1', name: 'propose_file', arguments: { path: 'notes.txt', content: 'done' } }], stopReason: 'toolUse' as const }
        : reads === 0
          ? { content: [{ type: 'toolCall' as const, id: 'read-1', name: 'read_file', arguments: { path: 'source.txt' } }], stopReason: 'toolUse' as const }
          : { content: [], stopReason: 'error' as const }
      if (model.provider === 'anthropic') fallbackSawResult = JSON.stringify(context).includes('source')
      if (response.content.some(item => item.name === 'read_file')) reads += 1
      const message = { role: 'assistant' as const, ...response, api: model.api, provider: model.provider, model: model.id, usage, timestamp: Date.now(), ...(response.stopReason === 'error' ? { errorMessage: 'provider unavailable' } : {}) }
      queueMicrotask(() => { stream.push({ type: 'start', partial: { ...message, content: [] } }); if (response.stopReason === 'error') stream.push({ type: 'error', reason: 'error', error: message }); else stream.push({ type: 'done', reason: 'toolUse', message }) })
      return stream
    }
    const result = await runPi(db, dir, task.taskId, run.runId, 'owner', { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 4 }, fake, { provider: 'anthropic', model: 'claude-sonnet-5-5', credentialRef: 'ANTHROPIC_API_KEY', maxTurns: 4 })
    assert.equal(result.status, 'waiting')
    assert.equal(reads, 1)
    assert.equal(fallbackSawResult, true)
    assert.equal(getEvents(db, dir, task.taskId, 0)?.filter(event => event.kind === 'tool.read').length, 1)
  } finally {
    db.close()
    if (oldOpenai === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldOpenai
    if (oldAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldAnthropic
    rmSync(dir, { recursive: true, force: true })
  }
})

await test('DeepSeek provider resolves and executes a proposal through the agent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-deepseek-'))
  const previous = process.env.DEEPSEEK_API_KEY
  process.env.DEEPSEEK_API_KEY = 'test-key'
  const db = openDatabase(dir)
  try {
    const task = createTask(db, dir, 'deepseek-test', '提出文件')
    const run = startRun(db, dir, task.taskId, 'model')
    const fake: StreamFn = model => {
      assert.equal(model.provider, 'deepseek')
      assert.equal(model.id, 'deepseek-flash')
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant' as const, content: [{ type: 'toolCall' as const, id: 'write-1', name: 'propose_file', arguments: { path: 'result.txt', content: 'ok' } }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: 'toolUse' as const, timestamp: Date.now() }
      queueMicrotask(() => { stream.push({ type: 'start', partial: { ...message, content: [] } }); stream.push({ type: 'done', reason: 'toolUse', message }) })
      return stream
    }
    const result = await runPi(db, dir, task.taskId, run.runId, 'owner', { provider: 'deepseek', model: 'deepseek-flash', credentialRef: 'DEEPSEEK_API_KEY', maxTurns: 2 }, fake)
    assert.equal(result.status, 'waiting')
    assert.deepEqual(getTaskRuns(db, dir, task.taskId).map(item => [item.modelProvider, item.modelId, item.inputTokens, item.outputTokens]), [['deepseek', 'deepseek-flash', 10, 5]])
  } finally {
    db.close()
    if (previous === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

await test('cancelling an in-flight model prevents late tools, requests and fallback', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-cancel-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), 'private')
    const task = createTask(db, dir, 'pi-cancel', 'read source')
    const run = startRun(db, dir, task.taskId, 'model')
    let calls = 0
    let aborted = false
    const fake: StreamFn = (model, _context, options) => {
      calls++
      options?.signal?.addEventListener('abort', () => { aborted = true })
      const stream = createAssistantMessageEventStream()
      const message = { role: 'assistant' as const, content: [{ type: 'toolCall' as const, id: 'late-read', name: 'read_file', arguments: { path: 'source.txt' } }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: 'toolUse' as const, timestamp: Date.now() }
      setImmediate(() => {
        cancelTask(db, dir, task.taskId)
        stream.push({ type: 'start', partial: { ...message, content: [] } })
        stream.push({ type: 'done', reason: 'toolUse', message })
      })
      return stream
    }
    const config = { provider: 'openai' as const, model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 4 }
    assert.deepEqual(await runPi(db, dir, task.taskId, run.runId, 'owner', config, fake, config), { status: 'cancelled', reason: 'TASK_CANCELLED' })
    assert.equal(calls, 1)
    assert.equal(aborted, true)
    assert.equal(getEvents(db, dir, task.taskId, 0)?.some(event => event.kind === 'tool.read'), false)
    assert.equal(db.prepare('SELECT count(*) AS n FROM actions WHERE run_id = ?').get(run.runId)?.n, 0)
    assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(task.taskId)?.status, 'cancelled')
  } finally {
    db.close()
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
