import type { DatabaseSync } from 'node:sqlite'
import { currentCheck } from '../tools/patch-check.js'
import { currentPatch } from '../tools/patch-store.js'
import { previewPatch } from '../tools/patch-preview.js'
import { canReadPlanFile, workScope } from './plans.js'
import { getConversation } from './store.js'

export function workPreview(db:DatabaseSync,workspace:string,taskId:string,branchId:string,candidateId:string,version:number) {
  const visible=db.prepare(`SELECT 1 FROM branch_tasks l JOIN branches b ON b.id=l.branch_id
    JOIN tasks t ON t.id=l.task_id WHERE b.id=? AND b.label='main' AND t.workspace=? AND t.id=? AND t.status='waiting'`)
    .get(branchId,workspace,taskId)
  if(!visible) throw new Error('TASK_NOT_FOUND')
  const scope=workScope(db,taskId)
  if(!scope?.patchDraft || scope.blocked || !canReadPlanFile(scope,scope.target)) throw new Error('TASK_NOT_FOUND')
  const result=previewPatch({db,workspace,taskId},candidateId,version)
  if(result.path!==scope.target) throw new Error('STALE_CANDIDATE')
  const {diff,truncated,added,removed}=result
  return {kind:'draftDiff' as const,candidateId,version,diff,truncated,added,removed}
}

// Project from authoritative task rows. Re-reading after a crash never creates duplicate timeline entries.
export function workItems(db:DatabaseSync,workspace:string,conversationId:string) {
  const conversation=getConversation(db,workspace,conversationId)
  const rows=db.prepare(`SELECT t.id,t.status,t.goal,w.position,w.plan_id,
    (SELECT turn_id FROM turn_tasks WHERE task_id=t.id AND conversation_id=? ORDER BY rowid DESC LIMIT 1) AS origin,
    (SELECT count(*) FROM task_events WHERE task_id=t.id AND kind='tool.read') AS reads,
    (SELECT count(*) FROM task_events WHERE task_id=t.id AND kind='model.requested') AS calls,
    (SELECT sum((julianday(coalesce(r.ended_at,'now'))-julianday(r.started_at))*86400000)
      FROM runs r JOIN steps s ON s.id=r.step_id WHERE s.task_id=t.id) AS elapsed
    FROM tasks t LEFT JOIN plan_work w ON w.task_id=t.id
    WHERE t.workspace=? AND t.id IN (SELECT task_id FROM branch_tasks WHERE branch_id=?)
    ORDER BY t.rowid DESC`).all(conversationId,workspace,conversation.branchId)
  return rows.map(row=>{
    const taskId=String(row.id)
    const scope=workScope(db,taskId)
    const guidance=db.prepare('SELECT * FROM work_guidance WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(taskId)
    const scheduled=!!db.prepare("SELECT 1 FROM work_schedule WHERE task_id=?").get(taskId)
    const draft=scope?.patchDraft && row.status==='waiting' ? currentPatch({db,workspace,taskId}) : null
    const verified=draft && scope?.checkId ? currentCheck({db,workspace,taskId}) : null
    const check=verified?.passed && verified.candidateId===draft?.candidateId ?
      {version:verified.checkVersion,attempt:verified.attempt}:null
    return {taskId,...(draft?{draft:{candidateId:draft.candidateId,version:draft.version,digest:draft.digest,...(scope?.checkId?{check}:{})}}:{}),branchId:conversation.branchId,scheduled,...(guidance?{guidance:{text:String(guidance.body),applied:!!guidance.applied_run,missed:!!guidance.missed}}:{}),status:String(row.status),title:scope?.target ?? String(row.goal).slice(0,100),
      messageId:row.origin?String(db.prepare("SELECT id FROM messages WHERE turn_id=? AND role='user'").get(row.origin)?.id ?? ''):'',
      turnId:String(row.origin ?? ''),planId:String(row.plan_id ?? ''),position:Number(row.position),
      blocked:scope?.blocked ?? false,reads:Number(row.reads),calls:Number(row.calls),elapsedMs:Math.max(0,Math.round(Number(row.elapsed)))}
  })
}

// Restrict to the visible ancestor turns before grouping. The newest checkpoint can
// have a null artifact after a restore, so never fall back to an older delivery.
export function workFacts(db:DatabaseSync,workspace:string,sources:{turnId:string;message:number}[]) {
  if (!sources.length) return []
  const rows=db.prepare(`WITH visible AS (
    SELECT l.task_id, json_extract(j.value,'$.message') AS position
    FROM json_each(?) j JOIN turn_tasks l ON l.turn_id=json_extract(j.value,'$.turnId')
    WHERE l.workspace=?
  ), grouped AS (
    SELECT task_id,min(position) AS first_message,group_concat(position ORDER BY position) AS messages
    FROM visible GROUP BY task_id
  )
  SELECT g.messages,t.status,w.position,f.target,f.version,f.actual_id,
    (SELECT a.status FROM actions a WHERE a.task_id=t.id ORDER BY a.rowid DESC LIMIT 1) AS approval
  FROM grouped g JOIN tasks t ON t.id=g.task_id AND t.workspace=?
  LEFT JOIN plan_work w ON w.task_id=t.id
  LEFT JOIN file_checkpoints p ON p.seq=(
    SELECT max(x.seq) FROM actions a JOIN file_checkpoints x ON x.action_id=a.id WHERE a.task_id=t.id)
  LEFT JOIN artifacts f ON f.id=p.artifact_id
  ORDER BY g.first_message,w.position`).all(JSON.stringify(sources),workspace,workspace)
  return rows.map(r=>({
    messages:String(r.messages).split(',').map(Number),step:Number(r.position),status:String(r.status),
    approval:r.approval===null?null:String(r.approval),
    delivered:r.target===null?null:{path:String(r.target),version:Number(r.version),digest:String(r.actual_id)}
  }))
}

// workFacts orders by first source message. Keep mixed launches fully expanded
// so approvals and delivery evidence retain their individual step positions.
export function compactWorkFacts(facts:ReturnType<typeof workFacts>) {
  type Fact=typeof facts[number]
  const result:(Fact | (Omit<Fact,'step'> & {steps:number[]}))[]=[]
  const launches=new Map<number,Fact[]>()
  for (const fact of facts) {
    const source=fact.messages[0]
    if (source===undefined) throw new Error('MISSING_TASK_SOURCE')
    const launch=launches.get(source)
    if (launch) launch.push(fact)
    else launches.set(source,[fact])
  }
  for (const launch of launches.values()) {
    const first=launch[0]
    if (!first) continue
    if (launch.length>1 && launch.every(fact=>fact.step>0 && fact.messages.length===1 &&
      fact.status===first.status && fact.approval===null && fact.delivered===null)) {
      result.push({messages:first.messages,steps:launch.map(fact=>fact.step),status:first.status,approval:null,delivered:null})
    } else result.push(...launch)
  }
  return result
}
