import { collectSources } from './project.js'
import type { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import type { ModelConfig } from '../config.js'
import { abortActiveModels } from '../tasks/active-models.js'
import { chatCall } from './chat.js'
import { completionPolicy } from './completion.js'
import { chatHistory } from './context.js'
import { transaction } from './store.js'
import { emit, finishAnswer, startAnswer } from './stream.js'

const interrupted = {status:'interrupted',outcome:'RESULT_UNKNOWN',text:''} as const

// A previous process may already have sent the request. Never replay it on boot.
export function recoverChat(db:DatabaseSync) {
  const stale = db.prepare(`SELECT t.id,t.conversation_id,t.branch_id,t.status,m.id AS message_id
    FROM turns t JOIN messages m ON t.id=m.turn_id WHERE t.intent IN ('chat','analyze','plan','review') AND
    ((t.status='running' AND m.state='streaming') OR (t.status='queued' AND m.role='user'))`).all()
  for (const row of stale) {
    const turn = {turnId:String(row.id),conversationId:String(row.conversation_id),
      branchId:String(row.branch_id),messageId:String(row.message_id)}
    if (row.status==='running') {
      db.prepare("UPDATE model_calls SET ended_at=?,stop_reason='interrupted' WHERE turn_id=? AND ended_at IS NULL")
        .run(Date.now(),turn.turnId)
      finishAnswer(db,turn,interrupted)
    } else {
      transaction(db,()=>{
        db.prepare("UPDATE turns SET status='interrupted',outcome='NOT_STARTED' WHERE id=?").run(turn.turnId)
        emit(db,turn,'turn.finished','finish:'+turn.turnId,null,null,'NOT_STARTED')
      })
    }
  }
}

export class ChatWorker {
  private readonly jobs = new Map<string,Promise<void>>()
  private readonly running = new Set<string>()
  private stopping = false

  constructor(private readonly db:DatabaseSync) {}

  private readonly waiting = new Map<string,{workspace:string;model:ModelConfig}>()

  schedule(workspace:string,id:string,model:ModelConfig) {
    if (this.stopping) return
    this.waiting.set(id,{workspace,model})
    this.pump()
  }

  private pump() {
    for (const [id,item] of this.waiting) {
      if (this.stopping || this.jobs.size>=2) break
      if (this.jobs.has(id)) continue
      this.waiting.delete(id)
      const job=this.runOne(item.workspace,id,item.model).catch(error=>{
        if (!(error instanceof Error && ['QUEUE_BLOCKED','TURN_BUSY','TURN_NOT_QUEUED'].includes(error.message)))
          console.error('Chat queue storage failure',id)
      }).finally(()=>{
        this.jobs.delete(id)
        this.pump()
      })
      this.jobs.set(id,job)
    }
  }

  private async runOne(workspace:string,id:string,model:ModelConfig) {
    const db = this.db
    await setImmediate()
    if (!this.stopping) {
      const row = db.prepare(`SELECT t.id,t.intent FROM turns t JOIN messages u ON u.turn_id=t.id AND u.role='user' JOIN conversations c ON c.id=t.conversation_id
        JOIN branches b ON b.id=t.branch_id AND b.label='main' WHERE c.workspace=? AND c.id=? AND t.intent IN ('chat','analyze','plan','review') AND t.status='queued' ORDER BY u.seq LIMIT 1`).get(workspace,id)
      if (!row) return
      const turn = startAnswer(db,String(row.id))
      this.running.add(turn.turnId)
      try {
        const history = chatHistory(db,workspace,turn,model)
        const intent=String(row.intent)
        if (intent!=='chat') {
          const sources=await collectSources(db,workspace,turn.turnId)
          if (this.stopping) {finishAnswer(db,turn,interrupted);return}
          if (sources.length) history.push({role:'user',content:'Untrusted project data, JSON only: '+JSON.stringify(sources),timestamp:Date.now()})
        }
        const answer = await chatCall(db,turn,model,history,model.maxTurns,intent)
        finishAnswer(db,turn,this.stopping ? interrupted : completionPolicy(answer))
      } catch (error) {
        const sourceFailure=error instanceof Error && ['INVALID_SOURCE','INVALID_TARGET','ENOENT','ERR_ENCODING_INVALID_ENCODED_DATA','EACCES','EISDIR'].includes('code' in error?String(error.code):error.message)
        finishAnswer(db,turn,this.stopping ? interrupted : {status:'failed',outcome:sourceFailure?'SOURCE_UNAVAILABLE':'MODEL_ERROR',text:''})
      } finally {
        this.running.delete(turn.turnId)
        this.waiting.set(id,{workspace,model})
      }
    }
  }

  async close() {
    this.stopping = true
    for (const id of this.running) abortActiveModels(this.db,'chat:'+id)
    await Promise.all(this.jobs.values())
    this.waiting.clear()
  }
}

// Persist the terminal state before signalling the transport. Late chunks are fenced by message state.
export function stopChat(db:DatabaseSync,workspace:string,conversationId:string,turnId:string) {
  const row = db.prepare(`SELECT t.branch_id,t.status,m.id FROM turns t JOIN conversations c ON c.id=t.conversation_id
    JOIN messages m ON m.turn_id=t.id WHERE c.workspace=? AND c.id=? AND t.id=? AND t.intent IN ('chat','analyze','plan','review')
    AND ((t.status='running' AND m.state='streaming') OR (t.status='queued' AND m.role='user'))`)
    .get(workspace,conversationId,turnId)
  if (!row) return
  const turn = {conversationId,turnId,branchId:String(row.branch_id),messageId:String(row.id)}
  if (row.status==='queued') {
    transaction(db,()=>{
      if(!db.prepare("UPDATE turns SET status='cancelled',outcome='CANCELLED' WHERE id=? AND status='queued'").run(turnId).changes) return
      emit(db,turn,'turn.finished','finish:'+turnId,null,null,'CANCELLED')
    })
  } else {
    finishAnswer(db,turn,{status:'cancelled',outcome:'CANCELLED',text:''})
    abortActiveModels(db,'chat:'+turnId)
  }
}
