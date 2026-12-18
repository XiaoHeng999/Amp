import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { ModelConfig } from '../config.js'
import { transaction } from './store.js'

export function beginCall(db:DatabaseSync, turnId:string, config:ModelConfig, limit=config.maxTurns): string {
  return transaction(db,()=>{
    if (!db.prepare("SELECT 1 FROM turns WHERE id=? AND status IN ('running','queued')").get(turnId)) throw new Error('TURN_CLOSED')
    const previous = db.prepare('SELECT count(*) AS n FROM model_calls WHERE turn_id=?').get(turnId)
    const attempt = Number(previous?.n)+1
    if (!Number.isSafeInteger(limit) || attempt > limit) throw new Error('MODEL_BUDGET_EXHAUSTED')
    const id = randomUUID()
    db.prepare(`INSERT INTO model_calls(id,turn_id,attempt,provider,model,started_at)
      VALUES(?,?,?,?,?,?)`).run(id,turnId,attempt,config.provider,config.model,Date.now())
    return id
  })
}

export function endCall(db:DatabaseSync, id:string, answer?:Pick<AssistantMessage,'usage'|'stopReason'>): void {
  const usage = answer?.usage
  const measured = usage && (usage.totalTokens || usage.input || usage.output || usage.cacheRead || usage.cacheWrite)
  db.prepare(`UPDATE model_calls SET ended_at=?,stop_reason=?,input_tokens=?,output_tokens=?,
    cache_read_tokens=?,cache_write_tokens=?
    WHERE id=? AND ended_at IS NULL`).run(Date.now(),answer?.stopReason ?? 'error',
      measured ? usage.input+usage.cacheRead+usage.cacheWrite : null,measured ? usage.output : null,
      measured ? usage.cacheRead : null,measured ? usage.cacheWrite : null,id)
}
