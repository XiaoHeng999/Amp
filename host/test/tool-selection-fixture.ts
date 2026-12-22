import { storePatch } from '../src/tools/patch-store.js'
import { dispatcherForRun } from '../src/tools/dispatcher.js'
import { createHash } from 'node:crypto'
import { codingTools } from '../src/domains/coding/coding-tools.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAssistantMessageEventStream, getCurrentTools } from '@earendil-works/pi-ai'
import type { StreamFn } from '@earendil-works/pi-agent-core'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun } from '../src/tasks/resume-service.js'
import { runPi } from '../src/pi-runner.js'

import { writeConversation } from '../src/conversations/commands.js'
import { getConversation } from '../src/conversations/store.js'
import { workItems } from '../src/conversations/work.js'

function plannedTask(db: ReturnType<typeof openDatabase>, dir: string, explore: boolean, patchDraft: boolean,submitForApproval:boolean) {
  if (explore) mkdirSync(join(dir, 'src'))
  const created = writeConversation(db, dir, { version: 1, command: 'conversation.create', requestId: 'create', title: 'B3' })
  if (created.kind !== 'created') throw new Error('CREATE_FAILED')
  const { id: conversationId, branchId } = created.conversation
  function submit(requestId: string) {
    const { revision, headMessageId } = getConversation(db, dir, conversationId)
    return { version: 1 as const, command: 'turn.submit' as const, requestId, conversationId, branchId,
      revision, expectedHead: headMessageId, parts: [{ kind: 'text' as const, text: 'produce answer' }] }
  }
  const plan = writeConversation(db, dir, { ...submit('save'), intent: 'plan', sources: ['in.txt'],
    steps: [{ goal: 'produce answer', target: patchDraft?'in.txt':'out.txt', ...(patchDraft?{patchDraft}:{}),...(submitForApproval?{submitForApproval}:{}), after: 0, ...(explore ? {readRoots:['src']} : {}) }] })
  if (plan.kind !== 'accepted') throw new Error('PLAN_FAILED')
  writeConversation(db, dir, { ...submit('launch'), intent: 'execute', launch: { planId: plan.accepted.turnId, positions: [1] } })
  const task = workItems(db, dir, conversationId)[0]
  if (!task) throw new Error('LAUNCH_FAILED')
  return task
}

type Call = 'submit_changes' | 'preview_diff' | 'propose_patch' | 'coding_test_report' | 'read_file' | 'propose_file' | 'ask_user'
export async function exercise(batches: Call[][], permissions: Set<string>, checked = false, change: (turn: number) => void = () => undefined, planned: boolean | 'submit' | 'revision' | 'patch' | 'explore' = false, coding = false) {
  const dir = mkdtempSync(join(tmpdir(), 'amp-selection-'))
  const db = openDatabase(dir)
  const previous = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  try {
    writeFileSync(join(dir, 'in.txt'), 'source')
    const { taskId } = planned ? plannedTask(db, dir, planned === 'explore', planned === 'patch' || planned === 'revision' || planned==='submit',planned==='submit') : createTask(db, dir, 'selection', 'produce answer')
    if (coding) codingTools(db,dir,taskId,()=>permissions).enable()
    let { runId } = startRun(db, dir, taskId, 'model')
    if(planned==='revision') {
      const ctx=dispatcherForRun(db,dir,runId).context
      const prior=storePatch(ctx,'in.txt',Buffer.from('source'),Buffer.from('first'),null)
      runId=startRun(db,dir,taskId,'model',prior.candidateId).runId
    }
    const declarationBytes: number[] = []
    const prompts: string[] = []
    const offered: string[][] = []
    const streamFn: StreamFn = (model, context) => {
      const system = context.messages.find(message => message.role === 'system')
      prompts.push(typeof system?.content === 'string' ? system.content : JSON.stringify(system?.content))
      const index = offered.length
      const tools = getCurrentTools(context.messages)
      offered.push(tools.map(tool => tool.name))
      declarationBytes.push(Buffer.byteLength(JSON.stringify(tools.map(({name, description, parameters}) =>
        ({ name, description, parameters })))))
      change(index)
      const content = (batches[index] ?? []).map((name, i) => ({
        type: 'toolCall' as const, name, id: index + '-' + i,
        arguments: name==='submit_changes'?{candidate_version:1}:name === 'propose_patch' ? {path:'in.txt',base_digest:createHash('sha256').update('source').digest('hex'),old_text:'source',new_text:'updated'}
          : name === 'preview_diff' || name === 'coding_test_report' ? {} : name === 'ask_user' ? { question: 'What name?' } : name === 'read_file' ? { path: 'in.txt' } : { path: 'out.txt', content: 'answer' },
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
    return { result, offered, declarationBytes, prompts,
      questions: Number(db.prepare('SELECT count(*) n FROM questions').get()?.n),
      blocked: events.filter(e => e.kind === 'tool.blocked').length,
      checks: events.filter(e => e.kind === 'check.started').length,
      reads: events.filter(e => e.kind === 'tool.read').length,
      dispatches: events.filter(e => e.kind === 'tool.dispatched').length,
      approvals: events.filter(e => e.kind === 'action.pending').length }
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    if (previous === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = previous
  }
}
