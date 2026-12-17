import {anchor,changeBranch,fork} from './branches.js'
import {changed} from './notify.js'
import { finishRun,replyToQuestion } from '../tasks/resume-service.js'
import { savePlan,prepareWork,workScope } from './plans.js'
import { resolveReference } from './references.js'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ConversationRequest, Receipt, Submit } from '../../../contracts/conversation.js'
import { getConversation, insertConversation, transaction } from './store.js'

type Write = Extract<ConversationRequest,{command:'branch.change'|'turn.submit'|'conversation.create'|'conversation.continue'}>

export function readReceipt(db:DatabaseSync, workspace:string, requestId:string, digest?:string): Receipt | null {
  const r = db.prepare(`SELECT r.*,s.task_id FROM conversation_receipts r
    LEFT JOIN conversation_sources s ON r.conversation_id=s.conversation_id
    WHERE r.workspace=? AND r.request_id=?`).get(workspace,requestId)
  if (!r) return null
  if (digest && r.payload_hash !== digest) throw new Error('REQUEST_CONFLICT')
  const branchId = String(r.branch_id)
  const revision = Number(r.revision)
  const id = String(r.conversation_id)
  const head = r.head_message_id === null ? null : String(r.head_message_id)
  if (r.turn_id === null) return {kind:'created',conversation:{id,title:String(r.title),branchId,revision,headMessageId:head,
    sourceTaskId:r.task_id === null ? null : String(r.task_id)}}
  return {kind:'accepted',accepted:{conversationId:id,branchId,revision,turnId:String(r.turn_id),messageId:String(head),cursor:Number(r.cursor)}}
}

function accept(db:DatabaseSync, workspace:string, request:Submit): Receipt {
  const {conversationId,requestId,intent,parts,history} = request
  let {branchId,expectedHead,revision}=request
  const current = getConversation(db,workspace,conversationId)
  if (db.prepare('SELECT archived_at FROM conversations WHERE id=?').get(conversationId)?.archived_at) throw new Error('HEAD_CHANGED')
  if (current.branchId !== branchId || current.headMessageId !== expectedHead || current.revision !== revision) throw new Error('HEAD_CHANGED')
  const candidate=history?.op==='regenerate'||history?.op==='retry'
  let retrySource:string|undefined
  if(history) {
    const source=anchor(db,current,history.messageId)
    if((history.op==='edit'?source.role!=='user':source.role!=='assistant') ||
      (history.op!=='retry' && intent!=='chat') || request.launch || request.steps || request.taskQuestion ||
      request.artifactIds || request.sources || request.replyTo) throw new Error('HEAD_CHANGED')
    if(history.op==='regenerate' && (source.status!=='done'||source.intent!=='chat')) throw new Error('HEAD_CHANGED')
    if(history.op==='retry') {
      if(source.status!=='failed'||source.intent!==intent||!['chat','plan','review','analyze'].includes(intent)) throw new Error('HEAD_CHANGED')
      retrySource=String(source.turn_id)
    }
    if(history.op==='continue' && (source.state!=='partial'||!db.prepare("SELECT 1 FROM message_parts WHERE message_id=? AND length(trim(text))>0").get(history.messageId)))
      throw new Error('HEAD_CHANGED')
    expectedHead=history.op==='continue'?history.messageId:source.parent_id===null?null:String(source.parent_id)
    branchId=fork(db,current,history.messageId,expectedHead,history.op)
    revision=getConversation(db,workspace,conversationId).revision
  }
  const turnId = randomUUID()
  const messageId = randomUUID()
  const now = Date.now()
  db.prepare(`INSERT INTO turns(id,conversation_id,branch_id,request_id,intent,status,created_at)
    VALUES(?,?,?,?,?,'queued',?)`).run(turnId,conversationId,branchId,requestId,intent,now)
  if(retrySource) db.prepare('INSERT INTO turn_inputs(turn_id,path) SELECT ?,path FROM turn_inputs WHERE turn_id=?').run(turnId,retrySource)
  if (request.taskQuestion) {
    const q=db.prepare(`SELECT s.task_id FROM questions q JOIN steps s ON q.step_id=s.id
      WHERE q.id=? AND q.status='open' AND s.task_id IN (
        SELECT task_id FROM conversation_sources WHERE workspace=? AND conversation_id=?
        UNION SELECT task_id FROM turn_tasks WHERE workspace=? AND conversation_id=?)`)
      .get(request.taskQuestion,workspace,conversationId,workspace,conversationId)
    if (!q) throw new Error('QUESTION_NOT_OPEN')
    const answer=parts.map(p=>p.text).join('')
    const run=replyToQuestion(db,workspace,'turn:'+turnId,request.taskQuestion,answer)
    if (!workScope(db,run.taskId)) finishRun(db,workspace,run.runId)
    db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'continued')").run(workspace,conversationId,turnId,run.taskId)
    db.prepare("UPDATE turns SET status='done',outcome='task_replied' WHERE id=?").run(turnId)
  }
  if (request.launch) prepareWork(db,workspace,request,turnId)
  if (request.steps) savePlan(db,branchId,turnId,request.steps)
  for (const path of request.sources ?? []) db.prepare('INSERT INTO turn_inputs(turn_id,path) VALUES(?,?)').run(turnId,path)
  if (intent==='chat' && !candidate) resolveReference(db,workspace,request,turnId)
  else if (db.prepare("SELECT 1 FROM turns WHERE branch_id=? AND status='waiting_for_user'").get(branchId)) throw new Error('QUESTION_OPEN')
  db.prepare(`INSERT INTO messages(id,conversation_id,turn_id,parent_id,role,state,seq)
    VALUES(?,?,?,?,?,?,(SELECT coalesce(max(seq),-1)+2 FROM messages WHERE conversation_id=?))`)
    .run(messageId,conversationId,turnId,expectedHead,candidate?'assistant':'user',candidate?'partial':'final',conversationId)
  if(history) db.prepare('INSERT INTO message_origins VALUES(?,?,?)').run(messageId,history.messageId,history.op)
  db.prepare(`INSERT INTO turn_queue(turn_id,predecessor,movable)
    SELECT id,(SELECT t.id FROM turns t JOIN messages m ON m.turn_id=t.id
      WHERE t.branch_id=? AND t.id<>? AND t.status IN ('queued','running') ORDER BY m.seq DESC LIMIT 1),?
    FROM turns WHERE id=? AND status='queued'`).run(branchId,turnId,
      Number(!history && intent==='chat' && parts.length===1 && !db.prepare('SELECT 1 FROM chat_selections WHERE turn_id=?').get(turnId)),turnId)
  const insert = db.prepare('INSERT INTO message_parts(message_id,position,kind,text) VALUES(?,?,?,?)')
  if(candidate) insert.run(messageId,0,'text','')
  else parts.forEach((part,index) => insert.run(messageId,index,part.kind,part.text))
  db.prepare('UPDATE branches SET revision=revision+1,head_message_id=? WHERE id=?').run(messageId,branchId)
  db.prepare('UPDATE conversations SET last_activity=? WHERE id=?').run(now,conversationId)
  const row = db.prepare(`INSERT INTO conversation_events(conversation_id,seq,kind,turn_id,message_id,source_key)
    VALUES(?,(SELECT max(seq)+1 FROM conversation_events WHERE conversation_id=?),'turn.accepted',?,?,?) RETURNING seq`)
    .get(conversationId,conversationId,turnId,messageId,'turn:'+turnId)
  changed(conversationId)
  return {kind:'accepted',accepted:{conversationId,branchId,turnId,messageId,revision:revision+1,cursor:Number(row?.seq)}}
}

function fromTask(db:DatabaseSync, workspace:string, taskId:string) {
  const origin=db.prepare("SELECT conversation_id FROM turn_tasks WHERE workspace=? AND task_id=? AND relation='created'").get(workspace,taskId)
  if (origin) return getConversation(db,workspace,String(origin.conversation_id))
  const source = db.prepare('SELECT conversation_id FROM conversation_sources WHERE workspace=? AND task_id=?').get(workspace,taskId)
  if (source) return getConversation(db,workspace,String(source.conversation_id))
  const task = db.prepare('SELECT goal FROM tasks WHERE workspace=? AND id=?').get(workspace,taskId)
  if (!task) throw new Error('TASK_NOT_FOUND')
  const goal = String(task.goal)
  const title = goal.startsWith('fixture:write:') ? '历史文件任务' : Array.from(goal).slice(0,100).join('')
  const c = insertConversation(db,workspace,title)
  db.prepare('INSERT INTO conversation_sources(workspace,conversation_id,task_id) VALUES(?,?,?)').run(workspace,c.id,taskId)
  return {...c,sourceTaskId:taskId}
}

export function writeConversation(db:DatabaseSync, workspace:string, request:Write): Receipt {
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  return transaction(db,() => {
    const saved = readReceipt(db,workspace,request.requestId,digest)
    if (saved) return saved
    const result: Receipt = request.command === 'turn.submit' ? accept(db,workspace,request)
      : {kind:'created',conversation:request.command==='branch.change'?changeBranch(db,workspace,request):request.command === 'conversation.continue' ? fromTask(db,workspace,request.taskId) : insertConversation(db,workspace,request.title)}
    const insert = db.prepare(`INSERT INTO conversation_receipts(workspace,request_id,payload_hash,conversation_id,
      branch_id,revision,head_message_id,title,turn_id,cursor) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    if (result.kind === 'created') {
      const c = result.conversation
      insert.run(workspace,request.requestId,digest,c.id,c.branchId,c.revision,c.headMessageId,c.title,null,null)
    } else {
      const a = result.accepted
      insert.run(workspace,request.requestId,digest,a.conversationId,a.branchId,a.revision,a.messageId,null,a.turnId,a.cursor)
    }
    return result
  })
}
