import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import type { AssistantMessage, Message } from '@earendil-works/pi-ai'
import { resolveModelCredential, type ModelConfig } from '../config.js'
import { configuredModels } from '../pi-models.js'
import { registerActiveModel } from '../tasks/active-models.js'

// No file tools or task Run are available to a chat turn.
export async function chatCall(db:DatabaseSync, turnId:string, config:ModelConfig, messages:Message[],
  delta:(callId:string,text:string)=>void): Promise<AssistantMessage> {
  const models = configuredModels(config)
  const model = models.getModel(config.provider,config.model)
  if (!model) throw new Error('MODEL_NOT_FOUND')
  const apiKey = resolveModelCredential(config)
  const id = randomUUID()
  db.prepare(`INSERT INTO model_calls(id,turn_id,attempt,provider,model,started_at)
    VALUES(?,?,1,?,?,?)`).run(id,turnId,config.provider,config.model,Date.now())
  const controller = new AbortController()
  const unregister = registerActiveModel(db,'chat:'+turnId,() => controller.abort())
  try {
    const stream = models.streamSimple(model,{
      systemPrompt:'You are Amp. Answer the user directly using only this conversation. You have no tools. Never claim file access or execution.',
      messages
    },{apiKey,signal:controller.signal,maxRetries:0,timeoutMs:30000,maxTokens:2048})
    for await (const event of stream) {
      if (event.type === 'text_delta' && event.delta && !controller.signal.aborted) delta(id,event.delta)
    }
    const answer = await stream.result()
    db.prepare('UPDATE model_calls SET ended_at=?,stop_reason=? WHERE id=?').run(Date.now(),answer.stopReason,id)
    return answer
  } catch (error) {
    controller.abort()
    db.prepare("UPDATE model_calls SET ended_at=?,stop_reason='error' WHERE id=?").run(Date.now(),id)
    throw error
  } finally { unregister() }
}
