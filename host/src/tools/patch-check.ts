import { appendTaskEvent } from '../storage/task-events.js'
import type { RunContext } from './dispatcher.js'
import { trainingRate } from './patch-policy.js'
import { currentPatch, patchBytes, pausePatch } from './patch-store.js'

type Owner=Pick<RunContext,'db'|'workspace'|'taskId'>
type Draft=NonNullable<ReturnType<typeof currentPatch>>

export function currentCheck(owner:Owner) {
  const draft=currentPatch(owner)
  if (!draft) return null
  const row=owner.db.prepare(`SELECT * FROM patch_checks WHERE candidate_id=? AND run_id=? AND candidate_version=?
    AND base_digest=? AND digest=? AND check_id=? AND check_version=?`).get(draft.candidateId,draft.runId,
    draft.version,draft.baseDigest,draft.digest,trainingRate.id,trainingRate.version)
  if (!row || draft.path!==trainingRate.target) return null
  // Do not present a valid receipt when either saved snapshot is no longer intact.
  try { patchBytes(owner,draft.candidateId) }
  catch(error) {
    if(error instanceof Error && ['INVALID_SNAPSHOT','INVALID_PATCH_SNAPSHOT','STALE_CANDIDATE'].includes(error.message)) return null
    throw error
  }
  return {candidateId:draft.candidateId,version:draft.version,digest:draft.digest,checkId:trainingRate.id,
    checkVersion:trainingRate.version,attempt:Number(row.attempt),passed:!!row.passed,diagnostic:String(row.diagnostic)}
}

// A pure, bounded checker runs in the same transaction as its immutable receipt.
export function checkDraft(ctx:RunContext,expected:Draft,signal?:AbortSignal,continueRun=false) {
  const {db,taskId,runId}=ctx
  db.exec('BEGIN IMMEDIATE')
  try {
    const active=()=>{
      if(signal?.aborted || !db.prepare(`SELECT 1 FROM runs r JOIN steps s ON r.step_id=s.id
        JOIN tasks t ON t.id=s.task_id WHERE t.id=? AND t.workspace=? AND t.status='running'
        AND r.id=? AND r.status='running'`).get(taskId,ctx.workspace,runId)) throw new Error('RUN_NOT_ACTIVE')
      const permissions=ctx.currentPermissions()
      if(!permissions.has('workspace.read') || !permissions.has('workspace.check')) throw new Error('TOOL_FORBIDDEN')
    }
    active()
    const draft=currentPatch(ctx)
    if(!draft || draft.runId!==runId || draft.path!==trainingRate.target || draft.candidateId!==expected.candidateId ||
      draft.version!==expected.version || draft.digest!==expected.digest || draft.baseDigest!==expected.baseDigest) throw new Error('STALE_CANDIDATE')
    if(db.prepare('SELECT 1 FROM patch_checks WHERE run_id=? AND digest=?').get(runId,draft.digest)) throw new Error('REPEATED_FAILED_PROPOSAL')
    const attempt=1+Number(db.prepare('SELECT count(*) n FROM patch_checks WHERE run_id=?').get(runId)?.n)
    if(attempt>trainingRate.maxAttempts) throw new Error('CHECK_ATTEMPTS_EXHAUSTED')
    const {original,proposed}=patchBytes(ctx,draft.candidateId)
    appendTaskEvent(db,taskId,'check.started',JSON.stringify({runId,attempt,candidateId:draft.candidateId}))
    const result=trainingRate.evaluate(original,proposed)
    active()
    db.prepare(`INSERT INTO patch_checks(candidate_id,run_id,candidate_version,base_digest,digest,check_id,
      check_version,attempt,passed,diagnostic) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(draft.candidateId,runId,draft.version,
      draft.baseDigest,draft.digest,trainingRate.id,trainingRate.version,attempt,Number(result.passed),result.diagnostic)
    if(result.passed && !continueRun) pausePatch(ctx,draft.candidateId)
    const receipt=currentCheck(ctx)
    if(!receipt) throw new Error('STALE_CANDIDATE')
    appendTaskEvent(db,taskId,result.passed?'check.passed':'check.failed',JSON.stringify(receipt))
    db.exec('COMMIT')
    return receipt
  } catch(error) { db.exec('ROLLBACK'); throw error }
}
