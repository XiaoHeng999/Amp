import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { saveBytes, getSnapshot } from '../storage/snapshots.js'
import { appendTaskEvent } from '../storage/task-events.js'
import type { RunContext } from './dispatcher.js'

type Owner = Pick<RunContext,'db'|'workspace'|'taskId'>
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function currentPatch({db,workspace,taskId}: Owner) {
  const row=db.prepare(`SELECT p.* FROM patch_candidates p JOIN tasks t ON t.id=p.task_id
    WHERE t.workspace=? AND t.id=? AND p.status='draft'`).get(workspace,taskId)
  if (!row) return null
  return {candidateId:String(row.id),version:Number(row.version),runId:String(row.run_id),
    path:String(row.target),baseDigest:String(row.base_digest),digest:String(row.digest)}
}

function checkedBytes(db: DatabaseSync,id: string,expected: string) {
  const bytes=getSnapshot(db,id)?.bytes
  if (!bytes || digest(bytes)!==expected) throw new Error('INVALID_PATCH_SNAPSHOT')
  return bytes
}

export function patchBytes(owner: Owner,candidateId: string) {
  const current=currentPatch(owner)
  if (current?.candidateId!==candidateId) throw new Error('STALE_CANDIDATE')
  const row=owner.db.prepare("SELECT original_id,proposed_id FROM patch_candidates WHERE id=? AND task_id=? AND status='draft'").get(candidateId,owner.taskId)
  if (!row) throw new Error('STALE_CANDIDATE')
  return {original:checkedBytes(owner.db,String(row.original_id),current.baseDigest),
    proposed:checkedBytes(owner.db,String(row.proposed_id),current.digest)}
}

// The caller supplies the head observed before asynchronous source validation.
export function storePatch(ctx: RunContext,path: string,original: Buffer,proposed: Buffer,expectedId: string|null,continueRun=false) {
  const {db,workspace,taskId,runId}=ctx
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!db.prepare(`SELECT 1 FROM runs r JOIN steps s ON s.id=r.step_id JOIN tasks t ON t.id=s.task_id
        WHERE r.id=? AND t.id=? AND t.workspace=? AND t.status='running' AND r.status='running'`)
      .get(runId,taskId,workspace)) throw new Error('RUN_NOT_ACTIVE')
    const current=currentPatch(ctx)
    if ((current?.candidateId??null)!==expectedId || (current && current.path!==path)) throw new Error('STALE_CANDIDATE')
    const baseDigest=digest(original)
    const nextDigest=digest(proposed)
    if (baseDigest===nextDigest) throw new Error('PATCH_NO_CHANGE')
    if (current?.baseDigest===baseDigest && current.digest===nextDigest) throw new Error('DUPLICATE_CANDIDATE')
    if (current) db.prepare("UPDATE patch_candidates SET status='superseded' WHERE id=?").run(current.candidateId)
    const version=Number(db.prepare('SELECT coalesce(max(version),0)+1 n FROM patch_candidates WHERE task_id=?').get(taskId)?.n)
    const candidate={candidateId:randomUUID(),version,runId,path,baseDigest,digest:nextDigest}
    db.prepare(`INSERT INTO patch_candidates
      (id,task_id,run_id,target,version,original_id,proposed_id,base_digest,digest,status)
      VALUES (?,?,?,?,?,?,?,?,?,'draft')`).run(candidate.candidateId,taskId,runId,path,candidate.version,
        saveBytes(db,original).id,saveBytes(db,proposed).id,baseDigest,nextDigest)
    if (!continueRun) pausePatch(ctx,candidate.candidateId)
    appendTaskEvent(db,taskId,'patch.drafted',JSON.stringify(candidate))
    db.exec('COMMIT')
    return candidate
  } catch(error) { db.exec('ROLLBACK'); throw error }
}

// Called inside the same transaction as the draft or its passing check.
export function pausePatch({db,runId,taskId}:RunContext,candidateId:string) {
  db.prepare("UPDATE runs SET status='waiting',ended_at=?,stop_reason='patch_draft',result=? WHERE id=?")
      .run(new Date().toISOString(),candidateId,runId)
  db.prepare("UPDATE steps SET status='waiting',checkpoint='patch_draft' WHERE id=(SELECT step_id FROM runs WHERE id=?)").run(runId)
  db.prepare("UPDATE tasks SET status='waiting',version=version+1 WHERE id=?").run(taskId)
}
