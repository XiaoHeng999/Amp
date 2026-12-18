import { workFacts } from './work.js'
import { parseSteps } from './plans.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Message } from '@earendil-works/pi-ai'
import { configuredModels } from '../pi-models.js'
import type { ModelConfig } from '../config.js'
import type { ActiveTurn } from './stream.js'

// Start at the input for this answer, never at the latest message in a busy conversation.
export function chatHistory(db:DatabaseSync,workspace:string,turn:ActiveTurn,config:ModelConfig): Message[] {
  const rows = db.prepare(`WITH RECURSIVE lineage(id,parent_id,seq) AS (
    SELECT u.id,u.parent_id,u.seq FROM messages a JOIN messages u ON a.parent_id=u.id AND u.conversation_id=a.conversation_id AND u.role='user'
      JOIN conversations c ON c.id=a.conversation_id JOIN turns t ON t.id=a.turn_id
      WHERE c.workspace=? AND c.id=? AND a.id=? AND a.turn_id=? AND t.branch_id=? AND a.role='assistant'
    UNION ALL
    SELECT m.id,m.parent_id,m.seq FROM messages m JOIN lineage l ON m.id=l.parent_id
      WHERE m.conversation_id=? AND m.seq<l.seq
  )
  SELECT m.id,m.role,m.turn_id,t.outcome,t.created_at,c.model,c.provider,c.input_tokens,c.output_tokens,c.cache_read_tokens,c.cache_write_tokens,
    plan.version AS plan_version,plan.steps,artifact.target,artifact.version,artifact.actual_id,
    (SELECT group_concat(p.text,'' ORDER BY p.position) FROM message_parts p WHERE p.message_id=m.id AND p.kind='text') AS body
    FROM lineage l JOIN messages m ON l.id=m.id JOIN turns t ON t.id=m.turn_id
    LEFT JOIN model_calls c ON m.call_id=c.id
    LEFT JOIN workspace_plans plan ON plan.turn_id=t.id AND m.role='user'
    LEFT JOIN chat_selections selection ON selection.turn_id=t.id AND m.role='user'
    LEFT JOIN artifacts artifact ON artifact.id=selection.artifact_id
    WHERE ((m.state='final' AND (m.id=(SELECT parent_id FROM messages WHERE id=?) OR (t.status='done' AND t.outcome IN ('answered','superseded','tasks_created','plan_saved','task_replied'))))
      OR EXISTS(SELECT 1 FROM lineage child JOIN message_origins o ON o.message_id=child.id
        JOIN messages partial ON partial.id=o.origin_id WHERE o.operation='continue'
          AND (m.id=partial.id OR m.id=partial.parent_id))
      OR (m.role='user' AND EXISTS(SELECT 1 FROM lineage child JOIN messages a ON a.id=child.id
        JOIN turns done ON a.turn_id=done.id WHERE a.parent_id=m.id AND a.role='assistant' AND done.status='done')))
    AND m.role IN ('user','assistant') ORDER BY l.seq`).all(
    workspace,turn.conversationId,turn.messageId,turn.turnId,turn.branchId,turn.conversationId,turn.messageId)
  if (rows.at(-1)?.role!=='user') throw new Error('CHAT_INPUT_NOT_FOUND')
  const models = configuredModels(config)
  const model = models.getModel(config.provider,config.model)
  if (!model) throw new Error('MODEL_NOT_FOUND')
  // Only the current request carries live state. Never rewrite earlier user text after approval.
  type Fact=Omit<ReturnType<typeof workFacts>[number],'taskId'>
  const facts=new Map<string,Fact & {messages:number[]}>()
  return rows.map((row,index)=>{
    const timestamp = Number(row.created_at)
    const text = String(row.body)
    if (row.role==='user') {
      if(row.outcome==='tasks_created'||row.outcome==='task_replied') {
        for (const {taskId,...fact} of workFacts(db,workspace,String(row.turn_id))) {
          const previous=facts.get(taskId)
          if (previous) previous.messages.push(index+1)
          else facts.set(taskId,{messages:[index+1],...fact})
        }
        return {role:'user',content:text,timestamp}
      }
      if(row.outcome==='plan_saved') {
        const plan=row.plan_version===null ? undefined : {version:Number(row.plan_version),steps:parseSteps(JSON.parse(String(row.steps)))}
        return {role:'user',content:text+'\n计划记录（不代表执行结果）：'+JSON.stringify(plan),timestamp}
      }
      const version = row.target===null ? '' : JSON.stringify({
        path:row.target,version:row.version,digest:row.actual_id
      })
      const content=version ? text+'\n所选历史成果（仅元数据，未读取文件内容）：'+version : text
      const state=index===rows.length-1 && facts.size
        ? '\n已核实的任务状态（messages 为来源消息序号，从 1 开始，仅 delivered 非空表示交付）：'+JSON.stringify([...facts.values()])
        : ''
      return {role:'user',content:content+state,timestamp}
    }
    const cacheRead = Number(row.cache_read_tokens)
    const cacheWrite = Number(row.cache_write_tokens)
    const input = Number(row.input_tokens)-cacheRead-cacheWrite
    const output = Number(row.output_tokens)
    return {role:'assistant',content:[{type:'text',text}],timestamp,api:model.api,
      provider:String(row.provider),model:String(row.model),stopReason:'stop',
      usage:{input,output,cacheRead,cacheWrite,totalTokens:input+cacheRead+cacheWrite+output,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}}
  })
}
