import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { writeConversation } from '../src/conversations/commands.js'
import { getConversation } from '../src/conversations/store.js'
import { parseSteps, storedPlan, workScope } from '../src/conversations/plans.js'
import { parseConversationRequest } from '../src/conversations/protocol.js'
import { workItems } from '../src/conversations/work.js'
import type { Submit } from '../../contracts/conversation.js'

const step = { goal: '查看配置', target: 'report.txt', after: 0 }
function setup(t: TestContext) {
  const workspace = mkdtempSync(join(tmpdir(), 'amp-roots-'))
  const db = openDatabase(workspace)
  t.after(() => { db.close(); rmSync(workspace, { recursive: true, force: true }) })
  mkdirSync(join(workspace, 'src/sub'), { recursive: true })
  writeFileSync(join(workspace, 'src/sub/config.txt'), 'config')
  writeFileSync(join(workspace, 'source.txt'), 'source')
  const created = writeConversation(db, workspace, { version: 1, command: 'conversation.create', requestId: 'c', title: 'test' })
  assert.ok(created.kind === 'created')
  const { id: conversationId, branchId } = created.conversation
  function submit(fields: Partial<Submit>) {
    const { revision, headMessageId } = getConversation(db, workspace, conversationId)
    const parsed = parseConversationRequest({ version: 1, command: 'turn.submit', requestId:'r'+revision,
      conversationId, branchId, revision, expectedHead: headMessageId, parts: [{ kind: 'text', text: 'test' }], ...fields })
    assert.equal(parsed.command, 'turn.submit')
    const result = writeConversation(db, workspace, parsed)
    assert.ok(result.kind === 'accepted')
    return result.accepted.turnId
  }
  return { db, workspace, submit, conversationId }
}

await test('17.06a directory grants are optional, relative and persisted per step', t => {
  const { db, workspace, submit, conversationId } = setup(t)
  for (const readRoots of [null, 'src', [''], ['.'], ['/'], ['src/..'], ['src/'], ['.git'], ['src','src'], ['C:/src']]) {
    assert.throws(() => parseSteps([{ ...step, readRoots }]), /INVALID_PLAN/)
  }
  assert.deepEqual(parseSteps([{ ...step, readRoots: [] }]), [step])
  for (const root of ['source.txt', 'missing']) {
    assert.throws(() => submit({ intent:'plan', steps:[{ ...step, readRoots:[root] }] }), /INVALID_TARGET/)
  }
  const steps = [{ ...step, readRoots: ['src'] }, { ...step, target: 'legacy.txt' }]
  const planId = submit({ intent: 'plan', steps, sources: ['source.txt'] })
  assert.deepEqual(storedPlan(db,planId)?.steps, steps)
  submit({ intent: 'execute', launch: { planId, positions: [1,2] } })
  const items = workItems(db,workspace,conversationId)
  for (const item of items) {
    const scope = workScope(db, item.taskId)
    assert.deepEqual(scope?.readRoots, item.position === 1 ? ['src'] : [])
    assert.deepEqual(scope?.inputs, ['source.txt'])
  }
  assert.equal(items.length, 2)
})

await test('17.06a a removed directory prevents launch without creating a partial task', t => {
  const { db, workspace, submit, conversationId } = setup(t)
  const planId = submit({ intent: 'plan', steps: [step, { ...step, target: 'next.txt', readRoots: ['src'] }] })
  renameSync(join(workspace, 'src'), join(workspace, 'old'))
  assert.throws(() => submit({ intent: 'execute', launch: { planId, positions: [1,2] } }), /INVALID_TARGET/)
  assert.deepEqual(workItems(db,workspace,conversationId), [])
})
