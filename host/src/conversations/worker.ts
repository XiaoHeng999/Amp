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
    FROM turns t JOIN messages m ON t.id=m.turn_id WHERE t.intent='chat' AND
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

  constructor(private readonly db:DatabaseSync) { recoverChat(db) }

  schedule(workspace:string,id:string,model:ModelConfig) {
    if (this.stopping || this.jobs.has(id)) return
    const job = this.drain(workspace,id,model).catch(()=>{
      console.error('Chat queue storage failure',id)
    }).finally(()=>this.jobs.delete(id))
    this.jobs.set(id,job)
  }

  private async drain(workspace:string,id:string,model:ModelConfig) {
    const db = this.db
    await setImmediate()
    while (!this.stopping) {
      const row = db.prepare(`SELECT t.id FROM turns t JOIN conversations c ON c.id=t.conversation_id
        WHERE c.workspace=? AND c.id=? AND t.intent='chat' AND t.status='queued' ORDER BY t.rowid LIMIT 1`).get(workspace,id)
      if (!row) return
      const turn = startAnswer(db,String(row.id))
      this.running.add(turn.turnId)
      try {
        const history = chatHistory(db,workspace,turn,model)
        const answer = await chatCall(db,turn,model,history)
        finishAnswer(db,turn,this.stopping ? interrupted : completionPolicy(answer))
      } catch {
        finishAnswer(db,turn,this.stopping ? interrupted : {status:'failed',outcome:'MODEL_ERROR',text:''})
      } finally {
        this.running.delete(turn.turnId)
      }
    }
  }

  async close() {
    this.stopping = true
    for (const id of this.running) abortActiveModels(this.db,'chat:'+id)
    await Promise.all(this.jobs.values())
    recoverChat(this.db)
  }
}

// Persist the terminal state before signalling the transport. Late chunks are fenced by message state.
export function stopChat(db:DatabaseSync,workspace:string,conversationId:string,turnId:string) {
  const row = db.prepare(`SELECT t.branch_id,t.status,m.id FROM turns t JOIN conversations c ON c.id=t.conversation_id
    JOIN messages m ON m.turn_id=t.id WHERE c.workspace=? AND c.id=? AND t.id=? AND t.intent='chat'
    AND ((t.status='running' AND m.state='streaming') OR (t.status='queued' AND m.role='user'))`)
    .get(workspace,conversationId,turnId)
  if (!row) return
  const turn = {conversationId,turnId,branchId:String(row.branch_id),messageId:String(row.id)}
  if (row.status==='queued') {
    transaction(db,()=>{
      db.prepare("UPDATE turns SET status='cancelled',outcome='CANCELLED' WHERE id=?").run(turnId)
      emit(db,turn,'turn.finished','finish:'+turnId,null,null,'CANCELLED')
    })
  } else {
    finishAnswer(db,turn,{status:'cancelled',outcome:'CANCELLED',text:''})
    abortActiveModels(db,'chat:'+turnId)
  }
}
