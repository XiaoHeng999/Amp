import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import type { ModelConfig } from '../config.js'
import { transaction } from './store.js'

export function beginCall(db:DatabaseSync, turnId:string, config:ModelConfig, limit=config.maxTurns, budget?:{window:number;reserve:number}): string {
  return transaction(db,()=>{
    if (!db.prepare("SELECT 1 FROM turns WHERE id=? AND status IN ('running','queued')").get(turnId)) throw new Error('TURN_CLOSED')
    const previous = db.prepare('SELECT count(*) AS n FROM model_calls WHERE turn_id=?').get(turnId)
    const attempt = Number(previous?.n)+1
    if (!Number.isSafeInteger(limit) || attempt > limit) throw new Error('MODEL_BUDGET_EXHAUSTED')
    const id = randomUUID()
    db.prepare(`INSERT INTO model_calls(id,turn_id,attempt,provider,model,started_at,context_window,output_reserve)
      VALUES(?,?,?,?,?,?,?,?)`).run(id,turnId,attempt,config.provider,config.model,Date.now(),budget?.window ?? null,budget?.reserve ?? null)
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

// Only completed conversation calls with a known cache breakdown contribute to the ratio.
export function cacheReport(db:DatabaseSync,workspace:string) {
  const rows=db.prepare(`WITH ended AS (
    SELECT m.provider,m.model,t.intent,m.input_tokens,m.cache_read_tokens,m.cache_write_tokens,
      (m.input_tokens IS NOT NULL AND m.cache_read_tokens IS NOT NULL AND m.cache_write_tokens IS NOT NULL) AS measured
    FROM model_calls m JOIN turns t ON t.id=m.turn_id JOIN conversations c ON c.id=t.conversation_id
    WHERE c.workspace=? AND m.ended_at IS NOT NULL
  )
  SELECT provider,model,intent,count(*) AS calls,sum(measured) AS measured,
    sum(input_tokens) FILTER (WHERE measured) AS input,
    sum(cache_read_tokens) FILTER (WHERE measured) AS reads,
    sum(cache_write_tokens) FILTER (WHERE measured) AS writes
  FROM ended GROUP BY provider,model,intent ORDER BY provider,model,intent`).all(workspace)
  return rows.map(row=>({
    provider:String(row.provider),model:String(row.model),intent:String(row.intent),
    calls:Number(row.calls),measured:Number(row.measured),
    inputTokens:row.input,cacheReadTokens:row.reads,cacheWriteTokens:row.writes,
    readShare:Number(row.input)>0 ? Number(row.reads)/Number(row.input) : null
  }))
}

// Snapshot the provider's window at request time. Historical models may change limits.
export function contextReport(db:DatabaseSync,workspace:string) {
  return db.prepare(`WITH usage AS (
    SELECT m.provider,m.model,t.intent,m.context_window,m.output_reserve,m.input_tokens,
      1.0*m.input_tokens/m.context_window AS share,
      m.context_window-m.input_tokens-m.output_reserve AS remaining
    FROM model_calls m JOIN turns t ON t.id=m.turn_id JOIN conversations c ON c.id=t.conversation_id
    WHERE c.workspace=? AND m.ended_at IS NOT NULL
  )
  SELECT provider,model,intent,context_window AS windowTokens,output_reserve AS outputReserve,
    count(*) AS calls,count(share) AS measured,max(share) AS peakInputShare,
    min(remaining) AS minHeadroomTokens,sum(share>=0.6) AS softLimitCalls,
    sum(remaining<=0) AS reserveExhaustedCalls
  FROM usage GROUP BY provider,model,intent,context_window,output_reserve
  ORDER BY provider,model,intent,context_window,output_reserve`).all(workspace)
}
