import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask, getEvents } from '../src/tasks/task-service.js'
import { startRun, cancelTask } from '../src/tasks/resume-service.js'
import { ToolDispatcher } from '../src/tools/dispatcher.js'
import { proposalCheck } from '../src/tasks/proposal-check.js'
import { adaptQuestionTool, adaptProposalTool, piReadTool, piProposeTool } from '../src/pi-tools.js'
import { getAction } from '../src/tools/actions.js'
import { readFileSync } from 'node:fs'

await test('05.04 Pi read delegates to Host and records the same Run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-read-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), '样例内容\n')
    const task = createTask(db, dir, 'read-1', '读取样例')
    const run = startRun(db, dir, task.taskId, 'model')
    const result = await piReadTool(db, dir, task.taskId, run.runId).execute('call-1', { path: 'source.txt' })
    assert.equal(result.content[0]?.type, 'text')
    assert.deepEqual(result.details, { runId: run.runId, path: 'source.txt' })
    assert.match(getEvents(db, dir, task.taskId, 0)?.find(event => event.kind === 'tool.read')?.text ?? '', new RegExp(run.runId))
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('17.03 dispatcher rejects invalid, revoked and aborted reads before the handler', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-dispatch-'))
  const db = openDatabase(dir)
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  const { taskId } = createTask(db, dir, 'dispatch', 'read')
  const { runId } = startRun(db, dir, taskId, 'model')
  const permissions = new Set(['workspace.read'])
  const read = piReadTool(db, dir, taskId, runId, undefined, () => permissions)
  const path = 'source.txt'
  writeFileSync(join(dir, path), 'content')
  assert.throws(() => read.execute('extra', { path, runId }), /INVALID_TOOL_ARGUMENT/)
  const inherited = {}
  Object.setPrototypeOf(inherited, { path })
  assert.throws(() => read.execute('inherited', inherited), /INVALID_TOOL_ARGUMENT/)
  assert.throws(() => read.execute('abort', { path }, AbortSignal.abort()), /RUN_NOT_ACTIVE/)
  permissions.clear()
  assert.throws(() => read.execute('revoked', { path }), /TOOL_FORBIDDEN/)
  permissions.add('workspace.read')
  const result = await read.execute('allowed', { path })
  assert.deepEqual(result.content, [{ type: 'text', text: 'content' }])
  const events = getEvents(db, dir, taskId, 0)?.filter(e => e.kind.startsWith('tool.'))
  assert.deepEqual(events?.map(e => e.kind), ['tool.dispatched', 'tool.read'])
  assert.deepEqual(JSON.parse(events?.[0]?.text ?? ''), { runId, callId: 'allowed', tool: 'workspace.read_file' })
})

await test('05.05 Pi proposal creates a pending action without changing the target', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-propose-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), '原内容\n')
    const task = createTask(db, dir, 'propose-1', '修改样例')
    const run = startRun(db, dir, task.taskId, 'model')
    const result = await piProposeTool(db, dir, run.runId, 'owner').execute('call-2', { path: 'source.txt', content: '新内容\n' })
    const detail = result.details as { actionId: string }
    assert.equal(getAction(db, dir, detail.actionId)?.status, 'pending')
    assert.equal(readFileSync(join(dir, 'source.txt'), 'utf8'), '原内容\n')
    assert.equal(result.terminate, true)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

await test('read tool refuses access after task cancellation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pi-read-cancel-'))
  const db = openDatabase(dir)
  try {
    writeFileSync(join(dir, 'source.txt'), 'private')
    const task = createTask(db, dir, 'cancel-read', 'read')
    const run = startRun(db, dir, task.taskId, 'model')
    const tool = piReadTool(db, dir, task.taskId, run.runId)
    cancelTask(db, dir, task.taskId)
    assert.throws(() => tool.execute('late', { path: 'source.txt' }), /RUN_NOT_ACTIVE/)
    assert.equal(getEvents(db, dir, task.taskId, 0)?.some(event => event.kind === 'tool.read'), false)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

import { piQuestionTool } from '../src/pi-tools.js'
import { replyToQuestion,waitForQuestion } from '../src/tasks/resume-service.js'
await test('16.13 only reuse the immediate exact clarification, never another workspace or an approval',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'amp-repeat-'))
  const db=openDatabase(dir)
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  function answered(id:string,text:string) {
    const task=createTask(db,dir,id,'起草说明')
    const run=startRun(db,dir,task.taskId,'model')
    const {questionId}=waitForQuestion(db,dir,run.runId,text)
    const reply=replyToQuestion(db,dir,'answer-'+id,questionId,'季度总结')
    return {...reply,questionId}
  }
  const r=answered('title','标题是什么？')
  const tool=piQuestionTool(db,dir,r.runId)
  await assert.rejects(async()=>piQuestionTool(db,'foreign',r.runId).execute('x',{question:'标题是什么？'}),/RUN_NOT_ACTIVE/)
  const result=await tool.execute('title',{question:' 标题是什么? '})
  assert.deepEqual(result.details,{questionId:r.questionId,reused:true})
  assert.match(JSON.stringify(result.content),/季度总结/)
  assert.ok(!result.terminate)
  assert.equal(db.prepare("SELECT count(*) n FROM questions WHERE status='open'").get()?.n,0)
  assert.equal(db.prepare('SELECT status FROM runs WHERE id=?').get(r.runId)?.status,'running')
  assert.equal((await tool.execute('other',{question:'副标题是什么？'})).terminate,true)
  const consent=answered('consent','是否确认覆盖？')
  assert.equal((await piQuestionTool(db,dir,consent.runId).execute('again',{question:'是否确认覆盖？'})).terminate,true)
  for(const [i,question] of ['是否可以移除旧版本？','是否可以清空草稿？','Should I remove the draft?','Clear the workspace?'].entries()){
    const reply=answered('action-'+i,question)
    const repeat=await piQuestionTool(db,dir,reply.runId).execute('repeat',{question})
    assert.equal(repeat.terminate,true,question)
  }
  const changed=answered('changed','标题是什么？')
  db.prepare('INSERT INTO work_guidance(request_id,task_id,body,applied_run) VALUES(?,?,?,?)')
    .run('revise',changed.taskId,'标题待定',changed.runId)
  assert.equal((await piQuestionTool(db,dir,changed.runId).execute('changed',{question:'标题是什么？'})).terminate,true)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
})

await test('17.04a proposal authorization is rechecked after validation and before creating an action', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'amp-dispatch-proposal-'))
  const db = openDatabase(workspace)
  t.after(() => { db.close(); rmSync(workspace, { recursive: true, force: true }) })
  const { taskId } = createTask(db, workspace, 'proposal', 'propose')
  const { runId } = startRun(db, workspace, taskId, 'model')
  const permissions = new Set(['workspace.propose'])
  const dispatcher = new ToolDispatcher({ db, workspace, taskId, runId, currentPermissions: () => permissions })
  const gate = proposalCheck(db, taskId, runId, {
    target: 'out.txt', inputs: [], maxAttempts: 1,
    check: () => { permissions.clear(); return Promise.resolve({ passed: true }) },
  })
  const tool = adaptProposalTool(dispatcher, 'owner', gate)
  const args = { path: 'out.txt', content: 'candidate' }
  await assert.rejects(tool.execute('extra', { ...args, actor: 'other' }), /INVALID_TOOL_ARGUMENT/)
  await assert.rejects(tool.execute('aborted', args, AbortSignal.abort()), /RUN_NOT_ACTIVE/)
  await assert.rejects(tool.execute('revoked', args), /TOOL_FORBIDDEN/)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n, 0)
  assert.equal(getEvents(db, workspace, taskId, 0)?.filter(e => e.kind === 'tool.dispatched').length, 1)
})

await test('17.04b invalid or revoked questions never pause the Run or create duplicate questions', async t => {
  const workspace = mkdtempSync(join(tmpdir(), 'amp-dispatch-question-'))
  const db = openDatabase(workspace)
  t.after(() => { db.close(); rmSync(workspace, { recursive: true, force: true }) })
  const { taskId } = createTask(db, workspace, 'clarify', 'ask')
  const { runId } = startRun(db, workspace, taskId, 'model')
  const permissions = new Set(['interaction.ask'])
  const tool = adaptQuestionTool(new ToolDispatcher({ db, workspace, taskId, runId, currentPermissions: () => permissions }))
  const args = { question: '学习率是多少？' }
  await assert.rejects(tool.execute('extra', { ...args, taskId }), /INVALID_TOOL_ARGUMENT/)
  await assert.rejects(tool.execute('cancel', args, AbortSignal.abort()), /RUN_NOT_ACTIVE/)
  permissions.clear()
  await assert.rejects(tool.execute('revoked', args), /TOOL_FORBIDDEN/)
  assert.equal(db.prepare('SELECT count(*) n FROM questions').get()?.n, 0)
  assert.equal(db.prepare('SELECT status FROM runs WHERE id=?').get(runId)?.status, 'running')
  permissions.add('interaction.ask')
  assert.equal((await tool.execute('first', args)).terminate, true)
  await assert.rejects(tool.execute('repeat', args), /RUN_NOT_ACTIVE/)
  assert.equal(db.prepare('SELECT count(*) n FROM questions').get()?.n, 1)
})
