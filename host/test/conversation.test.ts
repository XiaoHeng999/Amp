import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseConversationRequest } from '../src/conversations/protocol.js'

await test('15.A02 validate conversation commands and disallow role spoofing', () => {
  const fixture: unknown = JSON.parse(readFileSync(new URL('../../../contracts/examples/conversation.json',import.meta.url),'utf8'))
  assert.ok(fixture && typeof fixture === 'object' && 'request' in fixture)
  const request = parseConversationRequest(fixture.request)
  assert.deepEqual(request,fixture.request)
  for (const patch of [{version:2},{requestId:''},{branchId:null},{command:'turn.overwrite'},{role:'assistant'},
    {revision:-1},{parts:[{kind:'html'}]},{parts:[{kind:'text',text:' '}]}]) {
    assert.throws(() => parseConversationRequest({...request,...patch}),/INVALID_REQUEST/)
  }
})

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'

function withDatabase(check: (db:DatabaseSync) => void) {
  const dir = mkdtempSync(join(tmpdir(),'amp-talk-'))
  const db = openDatabase(dir)
  try { check(db) } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
}

await test('15.A04 independent chats, many linked tasks and unlinked tasks remain isolated', () => withDatabase(db => {
  db.exec(`INSERT INTO conversations(id,workspace,title,last_activity) VALUES('c','w','title',1);
    INSERT INTO branches(id,conversation_id,label) VALUES('b','c','main');
    INSERT INTO turns(id,conversation_id,branch_id,request_id,intent,status,created_at)
      VALUES('t','c','b','r','chat','queued',1),('u','c','b','s','execute','queued',2);
    INSERT INTO model_calls(id,turn_id,attempt,provider,model,started_at) VALUES('a','t',1,'provider','model',1)`)
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get()?.n,0)
  const link = db.prepare("INSERT INTO turn_tasks VALUES('w','c','u',?,'created')")
  for (const name of ['1','2']) link.run(createTask(db,'w',name,name).taskId)
  const independent = createTask(db,'w','3','independent')
  assert.equal(db.prepare('SELECT count(*) AS n FROM turn_tasks').get()?.n,2)
  assert.equal(db.prepare('SELECT 1 FROM turn_tasks WHERE task_id=?').get(independent.taskId),undefined)
  const other = createTask(db,'other','1','private')
  assert.throws(() => link.run(other.taskId),/FOREIGN KEY/)
}))

import { getConversation, insertConversation, listConversations, transaction } from '../src/conversations/store.js'

await test('15.A05 conversation identity survives reopen and cannot cross workspaces', () => {
  const dir = mkdtempSync(join(tmpdir(),'amp-reopen-'))
  let db = openDatabase(dir)
  try {
    const first = transaction(db,() => insertConversation(db,'w1','原始会话'))
    db.close()
    db = openDatabase(dir)
    assert.deepEqual(getConversation(db,'w1',first.id),first)
    assert.deepEqual(listConversations(db,'w1'),[first])
    assert.deepEqual(listConversations(db,'w2'),[])
    assert.throws(() => getConversation(db,'w2',first.id),/NOT_FOUND/)
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}) }
})

import { readReceipt, writeConversation } from '../src/conversations/commands.js'
import type { Conversation, Submit } from '../../contracts/conversation.js'

function submit(c:Conversation, n:number): Submit {
  return {version:1,command:'turn.submit',requestId:'req-'+n,conversationId:c.id,branchId:c.branchId,expectedHead:c.headMessageId,
    revision:c.revision,intent:'chat',parts:[{kind:'text',text:'消息 '+n}]}
}

await test('15.A06 replay before head check, transactional rejection and scoped receipts', () => withDatabase(db => {
  const create = {version:1,command:'conversation.create',requestId:'new',title:'标题'} as const
  const first = writeConversation(db,'w',create)
  assert.ok(first.kind === 'created')
  const request = submit(first.conversation,1)
  const result = writeConversation(db,'w',request)
  assert.deepEqual(writeConversation(db,'w',request),result)
  assert.deepEqual(writeConversation(db,'w',create),first)
  assert.equal(readReceipt(db,'other',request.requestId),null)
  assert.throws(() => writeConversation(db,'w',{...request,intent:'plan'}),/REQUEST_CONFLICT/)
  assert.throws(() => writeConversation(db,'w',submit(first.conversation,2)),/HEAD_CHANGED/)
  const current = getConversation(db,'w',first.conversation.id)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON conversation_receipts BEGIN SELECT RAISE(ABORT,'fail'); END")
  assert.throws(() => writeConversation(db,'w',submit(current,2)),/fail/)
  assert.deepEqual(getConversation(db,'w',current.id),current)
  for (const name of ['turns','messages','message_parts']) assert.equal(db.prepare('SELECT count(*) AS n FROM '+name).get()?.n,1)
}))

import { eventsAfter, readSnapshot } from '../src/conversations/queries.js'

await test('15.A07 page 100 messages backwards, replay events forwards and preserve snapshot cursor', () => withDatabase(db => {
  const c = transaction(db,() => insertConversation(db,'w','chat'))
  for (let n=1;n<=100;n++) writeConversation(db,'w',submit(getConversation(db,'w',c.id),n))
  const page = readSnapshot(db,'w',c.id,null,47)
  assert.equal(page.cursor,101)
  assert.equal(page.hasMore,true)
  const older = readSnapshot(db,'w',c.id,page.messages[0]?.seq ?? null,100)
  assert.equal(older.hasMore,false)
  assert.deepEqual([...older.messages,...page.messages].map(m=>m.parts[0]),Array.from({length:100},(_,i)=>({kind:'text',text:'消息 '+(i+1)})))
  const first = eventsAfter(db,'w',c.id,0,50)
  assert.deepEqual(eventsAfter(db,'w',c.id,0,50),first)
  const second = eventsAfter(db,'w',c.id,first.cursor,100)
  assert.deepEqual([...first.events,...second.events].map(e=>e.seq),Array.from({length:101},(_,i)=>i+1))
  assert.deepEqual(eventsAfter(db,'w',c.id,101,1),{kind:'events',cursor:101,events:[],hasMore:false})
  assert.throws(() => eventsAfter(db,'x',c.id,0,1),/NOT_FOUND/)
  assert.throws(() => readSnapshot(db,'x',c.id,null,1),/NOT_FOUND/)
  writeConversation(db,'w',submit(page.conversation,101))
  assert.equal(eventsAfter(db,'w',c.id,page.cursor,1).cursor,102)
  const other = transaction(db,() => insertConversation(db,'w','second'))
  assert.equal(eventsAfter(db,'w',other.id,0,1).events[0]?.conversationId,other.id)
  assert.throws(() => db.prepare("INSERT INTO conversation_events(conversation_id,seq,kind,source_key) VALUES(?,2,'conversation.created','created')").run(other.id),/UNIQUE/)
}))

import { startRun } from '../src/tasks/resume-service.js'

await test('15.A08 continuing old work links once, without guessing messages or taking over execution', () => withDatabase(db => {
  const {taskId} = createTask(db,'project','old','goal')
  const request = {version:1,command:'conversation.continue',requestId:'continue',taskId} as const
  assert.throws(() => writeConversation(db,'other',request),/TASK_NOT_FOUND/)
  const first = writeConversation(db,'project',request)
  assert.ok(first.kind === 'created')
  assert.equal(first.conversation.sourceTaskId,taskId)
  assert.deepEqual(writeConversation(db,'project',{...request,requestId:'repeat'}),first)
  assert.deepEqual(readSnapshot(db,'project',first.conversation.id,null,10).messages,[])
  assert.equal(listConversations(db,'project').length,1)
  assert.equal(startRun(db,'project',taskId,'user_start').taskId,taskId)
}))
