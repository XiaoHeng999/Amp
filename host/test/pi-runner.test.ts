import { expectedRequests } from './pi-request-fixtures.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { writeConversation } from '../src/conversations/commands.js'
import { getConversation } from '../src/conversations/store.js'
import { workItems } from '../src/conversations/work.js'
import { getWaitingQuestions, replyToQuestion, startRun, getTaskRuns, cancelTask } from '../src/tasks/resume-service.js'
import { runPi, taskOutputLimit } from '../src/pi-runner.js'
import { approveAction, getAction } from '../src/tools/actions.js'

const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }

function requestSnapshot(context: Parameters<StreamFn>[1]) {
  const system = context.messages[0]
  assert.ok(system?.role === 'system')
  assert.ok(typeof system.content === 'string')
  const tools = system.toolsAdded?.map(({ name, description, parameters }) => ({ name, description, parameters }))
  assert.ok(tools)
  const users = context.messages.filter(message => message.role === 'user').map(message => message.content)
  return { prompt: system.content, tools, users }
}

function checkRequests(name: keyof typeof expectedRequests, requests: ReturnType<typeof requestSnapshot>[]) {
  assert.deepEqual(requests, expectedRequests[name])
  const sizes = requests.map(({ prompt, tools }) => [Buffer.byteLength(prompt), Buffer.byteLength(JSON.stringify(tools))])
  console.log(name, 'UTF-8 bytes per turn [system, tools]', JSON.stringify(sizes))
}

await test('17.01 B2 plan pauses for one clarification and resumes with the answer', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-plan-snapshot-'))
  const db = openDatabase(dir)
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  })
  const created = writeConversation(db, dir, { version: 1, command: 'conversation.create', requestId: 'create', title: 'B2' })
  assert.ok(created.kind === 'created')
  const { id: conversationId, branchId } = created.conversation
  const goal = '先问我要使用哪个学习率，再提交配置。'
  function submit(requestId: string) {
    const { revision, headMessageId } = getConversation(db, dir, conversationId)
    return { version: 1 as const, command: 'turn.submit' as const, requestId, conversationId, branchId,
      revision, expectedHead: headMessageId, parts: [{ kind: 'text' as const, text: goal }] }
  }
  const plan = writeConversation(db, dir, { ...submit('save'), intent: 'plan', steps: [{ goal, target: 'config.py', after: 0 }] })
  assert.ok(plan.kind === 'accepted')
  writeConversation(db, dir, { ...submit('launch'), intent: 'execute', launch: { planId: plan.accepted.turnId, positions: [1] } })
  const item = workItems(db, dir, conversationId)[0]
  assert.ok(item)
  const { taskId } = item
  const requests: ReturnType<typeof requestSnapshot>[] = []
  const fake: StreamFn = (model, context) => {
    requests.push(requestSnapshot(context))
    const call = requests.length === 1
      ? { name: 'ask_user', arguments: { question: '学习率是多少？' } }
      : { name: 'propose_file', arguments: { path: 'config.py', content: 'learning_rate = 0.001' } }
    const message = { role: 'assistant' as const, api: model.api, provider: model.provider, model: model.id, usage,
      content: [{ type: 'toolCall' as const, id: call.name, ...call }], stopReason: 'toolUse' as const, timestamp: Date.now() }
    const stream = createAssistantMessageEventStream()
    stream.push({ type: 'start', partial: { ...message, content: [] } })
    stream.push({ type: 'done', reason: 'toolUse', message })
    return stream
  }
  const run = (runId: string) => runPi(db, dir, taskId, runId, 'owner',
    { provider: 'openai', model: 'gpt-4.1-mini', credentialRef: 'OPENAI_API_KEY', maxTurns: 3 }, fake)
  assert.deepEqual(await run(startRun(db, dir, taskId, 'model').runId), { status: 'waiting' })
  const question = getWaitingQuestions(db, dir, taskId)[0]
  assert.ok(question)
  assert.equal(question.text, '学习率是多少？')
  const result = await run(replyToQuestion(db, dir, 'answer', question.id, '0.001').runId)
  assert.equal(result.status, 'waiting')
  assert.equal(getAction(db, dir, result.actionId ?? '')?.status, 'pending')
  assert.deepEqual(getTaskRuns(db, dir, taskId).map(r => r.stopReason ?? r.result), ['question', 'approval'])
  assert.equal(db.prepare('SELECT count(*) n FROM questions').get()?.n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n, 1)
  assert.throws(() => readFileSync(join(dir, 'config.py')), /ENOENT/)
  const dispatched = getEvents(db, dir, taskId, 0)?.filter(event => event.kind === 'tool.dispatched')
  const runs = getTaskRuns(db, dir, taskId)
  assert.deepEqual(dispatched?.map(event => JSON.parse(event.text) as unknown), [
    { runId: runs[0]?.id, callId: 'ask_user', tool: 'interaction.ask_user' },
    { runId: runs[1]?.id, callId: 'propose_file', tool: 'workspace.propose_file' },
  ])
  checkRequests('plan', requests)
})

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
    const requests: ReturnType<typeof requestSnapshot>[] = []
    const fake: StreamFn = (model, context) => {
      requests.push(requestSnapshot(context))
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
    checkRequests('ordinary', requests)
    const dispatched = getEvents(db, dir, task.taskId, 0)?.filter(event => event.kind === 'tool.dispatched')
    assert.deepEqual(dispatched?.map(event => JSON.parse(event.text) as unknown), [
      { runId: run.runId, callId: 'read-1', tool: 'workspace.read_file' },
      { runId: run.runId, callId: 'write-1', tool: 'workspace.propose_file' },
    ])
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

await test('truncated tool output stops without creating a partial proposal', async () => {
  assert.deepEqual(['', '511','4096','8192','8193','700.5'].map(taskOutputLimit),[512,512,4096,8192,512,512])
  const dir = mkdtempSync(join(tmpdir(), 'amp-length-'))
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  const db = openDatabase(dir)
  try {
    const {taskId} = createTask(db,dir,'limit','write train.py')
    const run = startRun(db,dir,taskId,'model')
    let calls = 0
    const fake: StreamFn = model => {
      calls++
      const stream = createAssistantMessageEventStream()
      const message = {role:'assistant' as const, content:[{type:'toolCall' as const, id:'partial', name:'propose_file',arguments:{path:'train.py',content:'def train('}}],
        api:model.api, provider:model.provider, model:model.id, usage, stopReason:'length' as const, timestamp:Date.now()}
      stream.push({type:'start',partial:{...message,content:[]}})
      stream.push({type:'done',reason:'length',message})
      return stream
    }
    const result = await runPi(db,dir,taskId,run.runId,'owner',{provider:'openai',model:'gpt-4.1-mini',credentialRef:'OPENAI_API_KEY',maxTurns:3},fake)
    assert.equal(result.reason,'MODEL_OUTPUT_LIMIT')
    assert.equal(calls,1)
    assert.equal(db.prepare('SELECT id FROM actions').get(),undefined)
  } finally {
    db.close()
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
    rmSync(dir,{recursive:true,force:true})
  }
})

for (const mode of ['recover','regression','repeat','limit','unavailable','cancel','wrong-path','reminder']) {
  await test('proposal checks · '+mode, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'amp-checked-'))
    const previous = process.env.OPENAI_API_KEY
    process.env.OPENAI_API_KEY = 'test-key'
    const db = openDatabase(dir)
    try {
      writeFileSync(join(dir,'spec.txt'),'data')
      const {taskId} = createTask(db,dir,'checked','produce answer')
      const {runId} = startRun(db,dir,taskId,'model')
      let calls=0
      const checked:string[]=[]
      const requests: ReturnType<typeof requestSnapshot>[] = []
      const offered:string[][]=[]
      const fake: StreamFn = (model,context) => {
        requests.push(requestSnapshot(context))
        const system=context.messages[0]
        offered.push(system?.role==='system' ? system.toolsAdded?.map(t=>t.name) ?? [] : [])
        calls++
        if (mode==='regression' && calls>=3) {
          const last=context.messages.at(-1)
          assert.ok(last?.role==='toolResult' && last.isError)
          assert.match(JSON.stringify(last.content),calls===3?/Preserve passing cases/:/newly broken 1.*Restore previously passing cases/)
          assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
        }
        const stream=createAssistantMessageEventStream()
        const read=calls===1
        const plain=mode==='reminder' && calls===2
        const call={type:'toolCall' as const,id:'c'+calls,name:read?'read_file':'propose_file',
          arguments:read?{path:'spec.txt'}:{path:mode==='wrong-path'?'other.txt':'answer.txt',content:calls===2||mode==='repeat'?'bad':mode==='regression' && calls===3?'partial':'ok'}}
        const reason=plain?'stop' as const:'toolUse' as const
        const metered={...usage,cacheRead:23,cacheWrite:7,totalTokens:45}
        const message={role:'assistant' as const,content:plain?[{type:'text' as const,text:'I will submit'}]:[call],
          api:model.api,provider:model.provider,model:model.id,usage:metered,stopReason:reason,timestamp:Date.now()}
        stream.push({type:'start',partial:{...message,content:[]}})
        stream.push({type:'done',reason,message})
        return stream
      }
      const result=await runPi(db,dir,taskId,runId,'owner',{provider:'openai',model:'gpt-4.1-mini',credentialRef:'OPENAI_API_KEY',maxTurns:4},fake,undefined,{
        inputs:['spec.txt'],target:'answer.txt',maxAttempts:mode==='limit'?1:3,
        check(source) {
          checked.push(source)
          if (mode==='unavailable') throw Error('private error')
          if (mode==='cancel') cancelTask(db,dir,taskId)
          if (mode==='regression') {
            const publicTests=[[[1],1],[[2],2]] as const
            return Promise.resolve(source==='ok'?{passed:true,publicTests,outcomes:[true,true]}:
              {passed:false,publicTests,outcomes:[source==='bad',source==='partial'],diagnostic:'mismatch'})
          }
          return Promise.resolve(source==='ok'?{passed:true}:{passed:false,diagnostic:'counterexample'})
        }
      })
      assert.deepEqual(offered[0],['read_file'])
      assert.deepEqual(offered[1],['propose_file'])
      assert.equal(readFileSync(join(dir,'spec.txt'),'utf8'),'data')
      assert.throws(()=>readFileSync(join(dir,'answer.txt')),/ENOENT/)
      if (mode==='recover'||mode==='reminder'||mode==='regression') {
        assert.equal(calls,mode==='regression'?4:3)
        assert.equal(getTaskRuns(db,dir,taskId)[0]?.stopReason, 'approval')
        if (mode!=='regression') checkRequests(mode, requests)
        const receipts=getEvents(db,dir,taskId,0)?.filter(e=>e.kind==='model.usage')
        assert.equal(receipts?.length,calls)
        assert.deepEqual(JSON.parse(receipts?.[0]?.text ?? '{}'),{input:10,output:5,cacheRead:23,cacheWrite:7,totalTokens:45})
        assert.deepEqual(checked,mode==='regression'?['bad','partial','ok']:mode==='recover'?['bad','ok']:['ok'])
        const action=getAction(db,dir,result.actionId ?? '')
        assert.equal(action?.status,'pending')
        assert.equal(action?.proposed.bytes?.toString(),'ok')
        assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,1)
      } else {
        const reasons:Record<string,string>={cancel:'TASK_CANCELLED',limit:'CHECK_ATTEMPTS_EXHAUSTED',repeat:'REPEATED_FAILED_PROPOSAL',unavailable:'CHECK_UNAVAILABLE','wrong-path':'budget_exhausted'}
        assert.equal(result.reason,reasons[mode])
        assert.equal(checked.length,mode==='wrong-path'?0:1)
        assert.equal(db.prepare('SELECT id FROM actions').get(),undefined)
        assert.ok(!JSON.stringify(getEvents(db,dir,taskId,0)).includes('private error'))
      }
    } finally {
      db.close()
      if (previous===undefined) delete process.env.OPENAI_API_KEY
      else process.env.OPENAI_API_KEY=previous
      rmSync(dir,{recursive:true,force:true})
    }
  })
}
