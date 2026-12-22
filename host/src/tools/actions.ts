import { canReadPlanFile,workScope } from '../conversations/plans.js'
import { projectPath } from '../conversations/project.js'
import { currentPatch,patchBytes } from './patch-store.js'
import { currentCheck } from './patch-check.js'
import { trainingRate } from './patch-policy.js'
import { identity,recordCheckpoint } from '../storage/checkpoints.js'
import { createHash,randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { readWorkspaceFile, resolveWorkspaceTarget, writeWorkspaceFile } from './file-tools.js'
import { captureOriginal, getSnapshot, saveBytes, type Snapshot } from '../storage/snapshots.js'
import { appendTaskEvent } from '../storage/task-events.js'
import { registerArtifact } from '../storage/artifacts.js'

export interface Action {
  id: string; taskId: string; stepId: string; runId: string; target: string; resolvedPath: string
  original: Snapshot; proposed: Snapshot; approver: string; expiresAt: string
  patchIdentity?: string
  status: string; attemptCount: number; taskVersion: number; executionRunId: string | null; result: string | null
}

export function diffHeaders(target:string, missing=false) {
  return [`--- ${missing?'/dev/null':`a/${target}`}`,`+++ b/${target}`]
}

export function previewAction(action: Pick<Action, 'original' | 'proposed' | 'target'>): string {
  const old = action.original.bytes?.toString('utf8') ?? ''
  const next = action.proposed.bytes?.toString('utf8') ?? ''
  if (old === next && action.original.kind === 'bytes') return ''
  const lines = (value: string): string[] => value.length ? value.replace(/\n$/, '').split('\n') : []
  return [
    ...diffHeaders(action.target,action.original.kind==='missing'),
    `@@ -1,${lines(old).length} +1,${lines(next).length} @@`,
    ...lines(old).map(line => `-${line}`),
    ...lines(next).map(line => `+${line}`),
  ].join('\n') + '\n'
}

export function getAction(db: DatabaseSync, workspace: string, actionId: string): Action | null {
  const row = db.prepare(`SELECT a.*, t.workspace FROM actions a JOIN tasks t ON t.id = a.task_id
    WHERE a.id = ? AND t.workspace = ?`).get(actionId, workspace)
  if (!row) return null
  const original = getSnapshot(db, String(row.original_id))
  const proposed = getSnapshot(db, String(row.proposed_id))
  if (!original || !proposed) throw new Error('MISSING_SNAPSHOT')
  const link=db.prepare('SELECT 1 FROM schema_migrations WHERE version=65').get()
    ? db.prepare('SELECT file_identity FROM patch_submissions WHERE action_id=?').get(actionId) : undefined
  return {
    ...(link?{patchIdentity:String(link.file_identity)}:{}),
    id: String(row.id), taskId: String(row.task_id), stepId: String(row.step_id), runId: String(row.run_id),
    target: String(row.target), resolvedPath: String(row.resolved_path), original, proposed, approver: String(row.approver), expiresAt: String(row.expires_at),
    status: String(row.status), attemptCount: Number(row.attempt_count), taskVersion: Number(row.task_version),
    executionRunId: row.execution_run_id === null ? null : String(row.execution_run_id), result: row.result === null ? null : String(row.result),
  }
}

export function proposeAction(db: DatabaseSync, workspace: string, runId: string, target: string, proposedBytes: Buffer, approver: string, expiresAt: string): Action {
  if (!approver || !Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now()) throw new Error('INVALID_REQUEST')
  const resolvedPath = resolveWorkspaceTarget(workspace, target)
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT r.step_id, r.status AS run_status, s.task_id, t.status AS task_status, t.version FROM runs r
      JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!row || row.run_status !== 'running' || row.task_status !== 'running') throw new Error('RUN_NOT_ACTIVE')
    const original = captureOriginal(db, workspace, target)
    const proposed = saveBytes(db, proposedBytes)
    if(db.prepare('SELECT 1 FROM schema_migrations WHERE version=65').get() && workScope(db,String(row.task_id))?.patchDraft)
      throw new Error('PATCH_DRAFT_ONLY')
    const action=insertPending(db,workspace,runId,String(row.task_id),String(row.step_id),Number(row.version),
      target,resolvedPath,original.id,proposed.id,approver,expiresAt)
    db.exec('COMMIT')
    return action
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

function insertPending(db:DatabaseSync,workspace:string,runId:string,taskId:string,stepId:string,version:number,
  target:string,resolvedPath:string,originalId:string,proposedId:string,approver:string,expiresAt:string) {
  const id = randomUUID()
  db.prepare(`INSERT INTO actions (id, task_id, step_id, run_id, target, resolved_path, original_id, proposed_id, approver, expires_at, task_version, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).run(id, taskId, stepId, runId, target, resolvedPath, originalId, proposedId, approver, expiresAt, version + 1)
  db.prepare("UPDATE runs SET status = 'waiting', ended_at = ?, result = 'approval' WHERE id = ?").run(new Date().toISOString(), runId)
  db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'awaiting_approval' WHERE id = ?").run(stepId)
  db.prepare("UPDATE tasks SET status = 'waiting', version = version + 1 WHERE id = ?").run(taskId)
  appendTaskEvent(db, taskId, 'action.pending', `动作 ${id} 等待审批：${target}`)
  const action=getAction(db,workspace,id)
  if(!action) throw new Error('MISSING_ACTION')
  return action
}

type Submission={taskId:string;candidateId:string;version:number;approver:string;runId?:string}

// A model is bound to its active Run. A manual submission requires a paused draft.
export function submitPatch(db:DatabaseSync,workspace:string,input:Submission):Action {
  const {taskId,candidateId,version,approver,runId}=input
  if(!approver) throw new Error('INVALID_ACTOR')
  db.exec('BEGIN IMMEDIATE')
  try {
    const row=db.prepare(`SELECT p.*,r.step_id,r.status run_status,r.stop_reason,r.result,t.status task_status,
      t.version task_version,x.action_id FROM patch_candidates p JOIN tasks t ON t.id=p.task_id
      JOIN runs r ON r.id=p.run_id JOIN steps s ON s.id=r.step_id AND s.task_id=t.id
      LEFT JOIN patch_submissions x ON x.candidate_id=p.id
      WHERE p.task_id=? AND t.workspace=? AND p.id=? AND p.version=?`).get(taskId,workspace,candidateId,version)
    if(!row || (runId!==undefined && runId!==row.run_id)) throw new Error('STALE_CANDIDATE')
    if(row.action_id) {
      const previous=getAction(db,workspace,String(row.action_id))
      if(previous?.approver!==approver) throw new Error('FORBIDDEN_APPROVER')
      db.exec('COMMIT')
      return previous
    }
    const owner={db,workspace,taskId}
    const draft=currentPatch(owner)
    const scope=workScope(db,taskId)
    if(!draft || draft.candidateId!==candidateId || !scope?.patchDraft || scope.blocked ||
      scope.target!==draft.path || !canReadPlanFile(scope,draft.path)) throw new Error('STALE_CANDIDATE')
    if(runId!==undefined) {
      if(!scope.submitForApproval || row.run_status!=='running' || row.task_status!=='running') throw new Error('TASK_NOT_READY')
    } else if(row.task_status!=='waiting' || row.run_status!=='waiting' || row.stop_reason!=='patch_draft' ||
      row.result!==candidateId) throw new Error('TASK_NOT_READY')
    const receipt=scope.checkId?currentCheck(owner):null
    if(scope.checkId && !receipt?.passed) throw new Error('PATCH_CHECK_REQUIRED')
    const {original}=patchBytes(owner,candidateId)
    let path:string,fileId:string
    try {
      path=projectPath(workspace,draft.path)
      fileId=identity(path)
      if(!readWorkspaceFile(workspace,draft.path).equals(original) || identity(path)!==fileId) throw new Error('ACTION_CONFLICT')
    } catch { throw new Error('ACTION_CONFLICT') }
    const action=insertPending(db,workspace,draft.runId,taskId,String(row.step_id),Number(row.task_version),
      draft.path,path,String(row.original_id),String(row.proposed_id),approver,new Date(Date.now()+3600000).toISOString())
    db.prepare('INSERT INTO patch_submissions(candidate_id,action_id,file_identity,check_id,check_version) VALUES(?,?,?,?,?)')
      .run(candidateId,action.id,fileId,receipt?.checkId??null,receipt?.checkVersion??null)
    db.prepare("UPDATE runs SET stop_reason='approval' WHERE id=?").run(draft.runId)
    db.prepare("UPDATE patch_candidates SET status='superseded' WHERE id=?").run(candidateId)
    db.exec('COMMIT')
    return action
  } catch(error) { db.exec('ROLLBACK'); throw error }
}

export function rejectAction(db: DatabaseSync, workspace: string, actionId: string, actor: string): Action {
  db.exec('BEGIN IMMEDIATE')
  try {
    const action = getAction(db, workspace, actionId)
    if (!action) throw new Error('ACTION_NOT_FOUND')
    if (action.status !== 'pending') throw new Error('ACTION_NOT_PENDING')
    if (action.approver !== actor) throw new Error('FORBIDDEN_APPROVER')
    db.prepare("UPDATE actions SET status = 'rejected', result = 'user_rejected' WHERE id = ?").run(actionId)
    db.prepare("UPDATE steps SET status = 'failed', checkpoint = 'approval_rejected' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'failed', version = version + 1 WHERE id = ?").run(action.taskId)
    appendTaskEvent(db, action.taskId, 'action.rejected', `动作 ${actionId} 已拒绝`)
    db.exec('COMMIT')
    const updated = getAction(db, workspace, actionId)
    if (!updated) throw new Error('MISSING_ACTION')
    return updated
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function expireAction(db: DatabaseSync, workspace: string, actionId: string, now = Date.now()): Action {
  db.exec('BEGIN IMMEDIATE')
  try {
    const action = getAction(db, workspace, actionId)
    if (!action) throw new Error('ACTION_NOT_FOUND')
    if (action.status !== 'pending') throw new Error('ACTION_NOT_PENDING')
    if (Date.parse(action.expiresAt) > now) throw new Error('ACTION_NOT_EXPIRED')
    db.prepare("UPDATE actions SET status = 'expired', result = 'approval_expired' WHERE id = ?").run(actionId)
    db.prepare("UPDATE steps SET status = 'failed', checkpoint = 'approval_expired' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'failed', version = version + 1 WHERE id = ?").run(action.taskId)
    appendTaskEvent(db, action.taskId, 'action.expired', `动作 ${actionId} 已过期`)
    db.exec('COMMIT')
    const updated = getAction(db, workspace, actionId)
    if (!updated) throw new Error('MISSING_ACTION')
    return updated
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function authorizeApproval(db: DatabaseSync, workspace: string, actionId: string, actor: string): Action {
  const action = getAction(db, workspace, actionId)
  if (!action) throw new Error('ACTION_NOT_FOUND')
  if (action.status !== 'pending') throw new Error('ACTION_NOT_PENDING')
  if (!actor || action.approver !== actor) throw new Error('FORBIDDEN_APPROVER')
  return action
}

export function claimTarget(db: DatabaseSync, action: Action): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db.prepare('SELECT action_id FROM target_locks WHERE resolved_path = ?').get(action.resolvedPath)
    if (existing && existing.action_id !== action.id) throw new Error('TARGET_BUSY')
    db.prepare('INSERT OR IGNORE INTO target_locks (resolved_path, action_id) VALUES (?, ?)').run(action.resolvedPath, action.id)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function releaseTarget(db: DatabaseSync, action: Action): void {
  db.prepare('DELETE FROM target_locks WHERE resolved_path = ? AND action_id = ?').run(action.resolvedPath, action.id)
}

function validSubmission(db:DatabaseSync,workspace:string,action:Action) {
  if(action.patchIdentity===undefined) return true
  const scope=workScope(db,action.taskId)
  if(!scope?.patchDraft || scope.blocked || scope.target!==action.target || !canReadPlanFile(scope,action.target) ||
    identity(projectPath(workspace,action.target))!==action.patchIdentity) return false
  const row=db.prepare(`SELECT p.base_digest,p.digest,x.check_id,x.check_version,c.passed
    FROM patch_submissions x JOIN patch_candidates p ON p.id=x.candidate_id
    LEFT JOIN patch_checks c ON c.candidate_id=p.id AND c.candidate_version=p.version AND c.run_id=p.run_id
      AND c.base_digest=p.base_digest AND c.digest=p.digest AND c.check_id=x.check_id AND c.check_version=x.check_version
    WHERE x.action_id=? AND p.task_id=? AND p.run_id=? AND p.target=? AND p.original_id=? AND p.proposed_id=?`)
    .get(action.id,action.taskId,action.runId,action.target,action.original.id,action.proposed.id)
  if(!row || row.check_id!==(scope.checkId??null) || !action.original.bytes || !action.proposed.bytes) return false
  if(scope.checkId && (row.check_version!==trainingRate.version || row.passed!==1)) return false
  return createHash('sha256').update(action.original.bytes).digest('hex')===row.base_digest &&
    createHash('sha256').update(action.proposed.bytes).digest('hex')===row.digest
}

export function preflightAction(db: DatabaseSync, workspace: string, action: Action): Action {
  const task = db.prepare('SELECT status, version FROM tasks WHERE id = ? AND workspace = ?').get(action.taskId, workspace)
  const validTask = task?.status === 'waiting' && task.version === action.taskVersion
  let validTarget = false
  try {
    validTarget = validSubmission(db,workspace,action) && resolveWorkspaceTarget(workspace, action.target) === action.resolvedPath && captureOriginal(db, workspace, action.target).id === action.original.id
  } catch { validTarget = false }
  if (validTask && validTarget && action.status === 'pending') return action
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare("UPDATE actions SET status = 'conflict', result = 'preflight_conflict' WHERE id = ? AND status = 'pending'").run(action.id)
    db.prepare("UPDATE steps SET status = 'failed', checkpoint = 'approval_conflict' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'failed', version = version + 1 WHERE id = ? AND status = 'waiting'").run(action.taskId)
    appendTaskEvent(db, action.taskId, 'action.conflict', `动作 ${action.id} 执行前状态冲突`)
    releaseTarget(db, action)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  throw new Error('ACTION_CONFLICT')
}

export function recordIntent(db: DatabaseSync, workspace: string, action: Action): Action {
  db.exec('BEGIN IMMEDIATE')
  try {
    const current = getAction(db, workspace, action.id)
    const task = db.prepare('SELECT status, version FROM tasks WHERE id = ?').get(action.taskId)
    const lock = db.prepare('SELECT action_id FROM target_locks WHERE resolved_path = ?').get(action.resolvedPath)
    if (!current || current.status !== 'pending' || task?.status !== 'waiting' || task.version !== action.taskVersion || lock?.action_id !== action.id) throw new Error('ACTION_NOT_READY')
    if(!validSubmission(db,workspace,current)) throw new Error('ACTION_CONFLICT')
    const executionRunId = randomUUID()
    db.prepare("INSERT INTO runs (id, step_id, reason, status, started_at) VALUES (?, ?, ?, 'running', ?)").run(executionRunId, action.stepId, `approval:${action.id}`, new Date().toISOString())
    db.prepare("UPDATE actions SET status = 'intent', attempt_count = attempt_count + 1, execution_run_id = ? WHERE id = ?").run(executionRunId, action.id)
    db.prepare("UPDATE steps SET status = 'running', checkpoint = 'write_intent' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'running', version = version + 1 WHERE id = ?").run(action.taskId)
    appendTaskEvent(db, action.taskId, 'action.intent', `动作 ${action.id} 已领取写入意图`)
    db.exec('COMMIT')
    const updated = getAction(db, workspace, action.id)
    if (!updated) throw new Error('MISSING_ACTION')
    return updated
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function writeApprovedAction(workspace: string, action: Action): void {
  if (action.status !== 'intent' || !action.proposed.bytes) throw new Error('ACTION_NOT_READY')
  if (resolveWorkspaceTarget(workspace, action.target) !== action.resolvedPath) throw new Error('ACTION_CONFLICT')
  if(action.patchIdentity && identity(projectPath(workspace,action.target))!==action.patchIdentity) throw new Error('ACTION_CONFLICT')
  writeWorkspaceFile(workspace, action.target, action.proposed.bytes, action.original.kind === 'missing',
    action.patchIdentity?action.original.bytes??undefined:undefined)
}

export function completeAction(db: DatabaseSync, workspace: string, actionId: string, recovered = false): Action {
  const action = getAction(db, workspace, actionId)
  if (!action) throw new Error('ACTION_NOT_FOUND')
  if (action.status === 'completed') return action
  if (action.status !== 'intent' || !action.proposed.bytes || !action.executionRunId) throw new Error('ACTION_NOT_READY')
  if (resolveWorkspaceTarget(workspace, action.target) !== action.resolvedPath) throw new Error('ACTION_RESULT_MISMATCH')
  const actualBytes = readWorkspaceFile(workspace, action.target)
  if (!actualBytes.equals(action.proposed.bytes)) throw new Error('ACTION_RESULT_MISMATCH')
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare("UPDATE actions SET status = 'completed', result = ? WHERE id = ? AND status = 'intent'").run(recovered ? 'verified_recovery' : 'verified_write', actionId)
    db.prepare("UPDATE runs SET status = 'completed', ended_at = ?, result = ? WHERE id = ? AND status = 'running'").run(new Date().toISOString(), recovered ? 'verified_recovery' : 'verified_write', action.executionRunId)
    db.prepare("UPDATE steps SET status = 'completed', checkpoint = 'completed' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'completed', version = version + 1 WHERE id = ?").run(action.taskId)
    const artifact = registerArtifact(db, action, actualBytes)
    recordCheckpoint(db,action,artifact.id)
    appendTaskEvent(db, action.taskId, 'action.completed', `动作 ${actionId} 已核实完成`)
    appendTaskEvent(db, action.taskId, 'artifact.created', `成果 ${artifact.id} 版本 ${artifact.version}`)
    releaseTarget(db, action)
    db.exec('COMMIT')
    const updated = getAction(db, workspace, actionId)
    if (!updated) throw new Error('MISSING_ACTION')
    return updated
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function approveAction(db: DatabaseSync, workspace: string, actionId: string, actor: string, afterWrite?: () => void): Action {
  const existing = getAction(db, workspace, actionId)
  if (existing && existing.approver !== actor) throw new Error('FORBIDDEN_APPROVER')
  if (existing?.status === 'completed') return existing
  const action = authorizeApproval(db, workspace, actionId, actor)
  if (Date.now() >= Date.parse(action.expiresAt)) return expireAction(db, workspace, actionId)
  claimTarget(db, action)
  preflightAction(db, workspace, action)
  let intent:Action
  try { intent=recordIntent(db,workspace,action) }
  catch(error) {
    if(action.patchIdentity && getAction(db,workspace,action.id)?.status==='pending') releaseTarget(db,action)
    throw error
  }
  try { writeApprovedAction(workspace,intent) }
  catch(error) {
    if(!intent.patchIdentity) throw error
    markUnconfirmed(db,intent)
    throw new Error('WRITE_REQUIRES_VERIFICATION')
  }
  afterWrite?.()
  return completeAction(db, workspace, actionId)
}

export function markUnconfirmed(db:DatabaseSync,action:Action) {
  const id=action.id
  db.exec('BEGIN IMMEDIATE')
  try {
    const changed=db.prepare("UPDATE actions SET status = 'verify', result = 'result_unconfirmed' WHERE id = ? AND status = 'intent'").run(id)
    if (!changed.changes) { db.exec('ROLLBACK'); return }
    if (action.executionRunId) db.prepare("UPDATE runs SET status = 'waiting', ended_at = ?, result = 'manual_verification' WHERE id = ? AND status = 'running'").run(new Date().toISOString(), action.executionRunId)
    db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'manual_verification' WHERE id = ?").run(action.stepId)
    db.prepare("UPDATE tasks SET status = 'waiting', version = version + 1 WHERE id = ?").run(action.taskId)
    appendTaskEvent(db, action.taskId, 'action.verify', `动作 ${id} 的文件结果待人工核实`)
    db.prepare('DELETE FROM target_locks WHERE action_id = ?').run(id)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
