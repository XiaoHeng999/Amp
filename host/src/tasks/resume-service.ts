import { abortActiveModels } from './active-models.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'
import { acceptsOutput, fixedQuestion } from './fixed-executor.js'

export interface RunResult { taskId: string; stepId: string; runId: string; version: number }

export function startRun(db: DatabaseSync, workspace: string, taskId: string, reason: string, reviseCandidateId?: string): RunResult {
  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT id, goal, version, status FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
    // Only the explicit report request may follow the last failed project test.
    const review = reason === 'coding_report' && task?.status === 'failed' && db.prepare(`
      SELECT 1 FROM steps s JOIN runs r ON r.step_id=s.id
      JOIN coding_change_sets cs ON cs.run_id=r.id AND cs.task_id=s.task_id
      JOIN coding_test_runs tr ON tr.change_set_id=cs.id
      WHERE s.task_id=? AND s.status='failed' AND s.checkpoint='test_needs_fix'
      AND r.status='failed' AND r.result='coding_test_report:' || tr.id
      AND r.rowid=(SELECT max(rr.rowid) FROM runs rr JOIN steps ss ON ss.id=rr.step_id WHERE ss.task_id=s.task_id)
    `).get(taskId)
    if (reviseCandidateId!==undefined) {
      const draft=db.prepare(`SELECT r.id,r.step_id FROM patch_candidates p JOIN runs r ON r.id=p.run_id
        WHERE p.task_id=? AND p.id=? AND p.status='draft' AND r.status='waiting' AND r.stop_reason='patch_draft' AND r.result=p.id`)
        .get(taskId,reviseCandidateId)
      if (task?.status!=='waiting' || !draft) throw new Error('TASK_NOT_READY')
      db.prepare("UPDATE runs SET status='cancelled' WHERE id=?").run(String(draft.id))
      db.prepare("UPDATE steps SET status='cancelled',checkpoint='patch_revision' WHERE id=?").run(String(draft.step_id))
    } else if (!task || (task.status !== 'ready' && task.status !== 'completed' && !review)) throw new Error('TASK_NOT_READY')
    const stepId = randomUUID()
    const runId = randomUUID()
    db.prepare('INSERT INTO steps (id, task_id, goal, status) VALUES (?, ?, ?, ?)').run(stepId, taskId, String(task.goal), 'running')
    db.prepare('INSERT INTO runs (id, step_id, reason, status, started_at) VALUES (?, ?, ?, ?, ?)').run(runId, stepId, reason, 'running', new Date().toISOString())
    db.prepare("UPDATE tasks SET status = 'running', version = version + 1 WHERE id = ?").run(taskId)
    appendTaskEvent(db, taskId, 'run.started', `Run ${runId} 已启动：${reason}`)
    db.exec('COMMIT')
    return { taskId, stepId, runId, version: Number(task.version) + 1 }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function waitForQuestion(db: DatabaseSync, workspace: string, runId: string, question: string): { questionId: string; version: number } {
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT r.status AS run_status, r.step_id, s.task_id, t.version
      FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
      WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!row || row.run_status !== 'running') throw new Error('RUN_NOT_ACTIVE')
    const stepId = String(row.step_id)
    const taskId = String(row.task_id)
    const questionId = randomUUID()
    db.prepare("INSERT INTO questions (id, step_id, run_id, text, status) VALUES (?, ?, ?, ?, 'open')").run(questionId, stepId, runId, question)
    db.prepare("UPDATE runs SET status = 'waiting', ended_at = ?, result = 'question' WHERE id = ?").run(new Date().toISOString(), runId)
    db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'awaiting_reply' WHERE id = ?").run(stepId)
    db.prepare("UPDATE tasks SET status = 'waiting', version = version + 1 WHERE id = ?").run(taskId)
    appendTaskEvent(db, taskId, 'task.waiting', `步骤 ${stepId} 等待回复，问题 ${questionId}：${question}`)
    db.exec('COMMIT')
    return { questionId, version: Number(row.version) + 1 }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export interface WaitingQuestion { id: string; stepId: string; runId: string; text: string }

export interface TaskRun { id: string; stepId: string; reason: string; status: string; result: string | null; modelProvider: string | null; modelId: string | null; inputTokens: number; outputTokens: number; stopReason: string | null }

export function getTaskRuns(db: DatabaseSync, workspace: string, taskId: string): TaskRun[] {
  const rows = db.prepare(`SELECT r.id, r.step_id, r.reason, r.status, r.result, r.model_provider, r.model_id, r.input_tokens, r.output_tokens, r.stop_reason FROM runs r
    JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE t.id = ? AND t.workspace = ? ORDER BY r.rowid`).all(taskId, workspace)
  return rows.map(row => ({ id: String(row.id), stepId: String(row.step_id), reason: String(row.reason), status: String(row.status), result: row.result === null ? null : String(row.result), modelProvider: row.model_provider === null ? null : String(row.model_provider), modelId: row.model_id === null ? null : String(row.model_id), inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens), stopReason: row.stop_reason === null ? null : String(row.stop_reason) }))
}

export function getWaitingQuestions(db: DatabaseSync, workspace: string, taskId: string): WaitingQuestion[] {
  const rows = db.prepare(`SELECT q.id, q.step_id, q.run_id, q.text FROM questions q
    JOIN steps s ON s.id = q.step_id JOIN tasks t ON t.id = s.task_id
    WHERE t.id = ? AND t.workspace = ? AND t.status = 'waiting' AND q.status = 'open' ORDER BY q.rowid`).all(taskId, workspace)
  return rows.map(row => ({ id: String(row.id), stepId: String(row.step_id), runId: String(row.run_id), text: String(row.text) }))
}

export function replyToQuestion(db: DatabaseSync, workspace: string, requestId: string, questionId: string, answer: string): RunResult {
  const nested=db.isTransaction
  db.exec(nested?'SAVEPOINT task_reply':'BEGIN IMMEDIATE')
  try {
    const receipt = db.prepare('SELECT question_id, answer, task_id, run_id, version FROM reply_receipts WHERE workspace = ? AND request_id = ?').get(workspace, requestId)
    if (receipt) {
      if (receipt.question_id !== questionId || receipt.answer !== answer) throw new Error('REQUEST_CONFLICT')
      const run = db.prepare('SELECT step_id FROM runs WHERE id = ?').get(String(receipt.run_id))
      if (!run) throw new Error('MISSING_RUN')
      db.exec(nested?'RELEASE task_reply':'COMMIT')
      return { taskId: String(receipt.task_id), stepId: String(run.step_id), runId: String(receipt.run_id), version: Number(receipt.version) }
    }
    const row = db.prepare(`SELECT q.status AS question_status, q.step_id, s.task_id, t.version, t.status AS task_status
      FROM questions q JOIN steps s ON s.id = q.step_id JOIN tasks t ON t.id = s.task_id
      WHERE q.id = ? AND t.workspace = ?`).get(questionId, workspace)
    if (!row || row.question_status !== 'open' || row.task_status !== 'waiting') throw new Error('QUESTION_NOT_OPEN')
    const taskId = String(row.task_id)
    const stepId = String(row.step_id)
    const runId = randomUUID()
    const version = Number(row.version) + 1
    db.prepare("UPDATE questions SET status = 'consumed', answer = ? WHERE id = ?").run(answer, questionId)
    db.prepare('INSERT INTO runs (id, step_id, reason, status, started_at) VALUES (?, ?, ?, ?, ?)').run(runId, stepId, `reply:${questionId}`, 'running', new Date().toISOString())
    db.prepare("UPDATE steps SET status = 'running', checkpoint = 'reply_received' WHERE id = ?").run(stepId)
    db.prepare("UPDATE tasks SET status = 'running', version = ? WHERE id = ?").run(version, taskId)
    appendTaskEvent(db, taskId, 'task.resumed', `问题 ${questionId} 已回复，Run ${runId} 已启动`)
    db.prepare('INSERT INTO reply_receipts (workspace, request_id, question_id, answer, task_id, run_id, version) VALUES (?, ?, ?, ?, ?, ?, ?)').run(workspace, requestId, questionId, answer, taskId, runId, version)
    db.exec(nested?'RELEASE task_reply':'COMMIT')
    return { taskId, stepId, runId, version }
  } catch (error) { db.exec(nested?'ROLLBACK TO task_reply; RELEASE task_reply':'ROLLBACK'); throw error }
}

export function finishRun(db: DatabaseSync, workspace: string, runId: string): { status: 'waiting' | 'completed'; version: number; questionId?: string } {
  const nested=db.isTransaction
  db.exec(nested?'SAVEPOINT task_reply':'BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT r.status AS run_status, r.reason, r.step_id, s.task_id, t.goal, t.version
      FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
      WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!row || row.run_status !== 'running' || typeof row.reason !== 'string' || !row.reason.startsWith('reply:')) throw new Error('RUN_NOT_ACTIVE')
    const questionId = row.reason.slice('reply:'.length)
    const question = db.prepare('SELECT answer FROM questions WHERE id = ? AND step_id = ? AND status = ?').get(questionId, String(row.step_id), 'consumed')
    if (!question || typeof question.answer !== 'string') throw new Error('MISSING_ANSWER')
    const taskId = String(row.task_id)
    const stepId = String(row.step_id)
    const version = Number(row.version) + 1
    const accepted = acceptsOutput(question.answer)
    db.prepare('UPDATE runs SET status = ?, ended_at = ?, result = ? WHERE id = ?').run(accepted ? 'completed' : 'waiting', new Date().toISOString(), accepted ? 'accepted' : 'missing_output', runId)
    if (accepted) {
      db.prepare("UPDATE steps SET status = 'completed', checkpoint = 'completed', output = ? WHERE id = ?").run(question.answer, stepId)
      db.prepare("UPDATE tasks SET status = 'completed', version = ? WHERE id = ?").run(version, taskId)
      appendTaskEvent(db, taskId, 'task.completed', `步骤 ${stepId} 验收通过：已提供交付内容`)
      db.exec(nested?'RELEASE task_reply':'COMMIT')
      return { status: 'completed', version }
    }
    const newQuestionId = randomUUID()
    db.prepare("INSERT INTO questions (id, step_id, run_id, text, status) VALUES (?, ?, ?, ?, 'open')").run(newQuestionId, stepId, runId, fixedQuestion(String(row.goal)))
    db.prepare("UPDATE steps SET status = 'waiting', checkpoint = 'awaiting_reply' WHERE id = ?").run(stepId)
    db.prepare("UPDATE tasks SET status = 'waiting', version = ? WHERE id = ?").run(version, taskId)
    appendTaskEvent(db, taskId, 'task.waiting', `步骤 ${stepId} 缺少规定输出，等待回复，问题 ${newQuestionId}`)
    db.exec(nested?'RELEASE task_reply':'COMMIT')
    return { status: 'waiting', version, questionId: newQuestionId }
  } catch (error) { db.exec(nested?'ROLLBACK TO task_reply; RELEASE task_reply':'ROLLBACK'); throw error }
}

export function cancelTask(db: DatabaseSync, workspace: string, taskId: string): { taskId: string; version: number } {
  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT version, status FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
    if (!task) throw new Error('TASK_NOT_FOUND')
    if (task.status === 'cancelled' || task.status === 'completed') throw new Error('TASK_NOT_ACTIVE')
    if (db.prepare("SELECT 1 FROM actions WHERE task_id=? AND status IN ('intent','verify')").get(taskId))
      throw new Error('WRITE_REQUIRES_VERIFICATION')
    if (db.prepare("SELECT 1 FROM mcp_actions WHERE task_id=? AND status IN ('intent','verify')").get(taskId))
      throw new Error('WRITE_REQUIRES_VERIFICATION')
    db.prepare("UPDATE runs SET status='cancelled',ended_at=?,result='task_cancelled' WHERE id IN (SELECT run_id FROM mcp_actions WHERE task_id=? AND status='pending')").run(new Date().toISOString(),taskId)
    db.prepare("UPDATE mcp_actions SET status='cancelled' WHERE task_id=? AND status='pending'").run(taskId)
    db.prepare("UPDATE runs SET status='cancelled' WHERE status='waiting' AND id IN (SELECT run_id FROM patch_candidates WHERE task_id=? AND status='draft')").run(taskId)
    db.prepare("UPDATE patch_candidates SET status='cancelled' WHERE task_id=? AND status='draft'").run(taskId)
    db.prepare("DELETE FROM target_locks WHERE action_id IN (SELECT id FROM actions WHERE task_id=? AND status='pending')").run(taskId)
    db.prepare("UPDATE actions SET status='expired',result='task_cancelled' WHERE task_id=? AND status='pending'").run(taskId)
    db.prepare("UPDATE questions SET status='consumed' WHERE status='open' AND step_id IN (SELECT id FROM steps WHERE task_id=?)").run(taskId)
    const version = Number(task.version) + 1
    db.prepare("UPDATE runs SET status = 'cancelled', ended_at = ?, result = 'task_cancelled' WHERE status = 'running' AND step_id IN (SELECT id FROM steps WHERE task_id = ?)").run(new Date().toISOString(), taskId)
    db.prepare("UPDATE steps SET status = 'cancelled', checkpoint = 'cancelled' WHERE task_id = ? AND status <> 'completed'").run(taskId)
    db.prepare("UPDATE tasks SET status = 'cancelled', version = ? WHERE id = ?").run(version, taskId)
    appendTaskEvent(db, taskId, 'task.cancelled', '用户取消任务，执行权已收回')
    db.exec('COMMIT')
    abortActiveModels(db, taskId)
    return { taskId, version }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function failRun(db: DatabaseSync, workspace: string, runId: string, reason: string): { taskId: string; version: number } {
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare(`SELECT r.status AS run_status, r.step_id, s.task_id, t.version
      FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
      WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!row || row.run_status !== 'running') throw new Error('RUN_NOT_ACTIVE')
    const taskId = String(row.task_id)
    const version = Number(row.version) + 1
    db.prepare("UPDATE runs SET status = 'failed', ended_at = ?, result = ? WHERE id = ?").run(new Date().toISOString(), reason, runId)
    db.prepare("UPDATE steps SET status = 'failed', checkpoint = 'failed' WHERE id = ?").run(String(row.step_id))
    // Drop unverified drafts and restore the prior paused version on failure or restart.
    const abandoned=db.prepare("UPDATE patch_candidates SET status='cancelled' WHERE run_id=? AND status='draft'").run(runId)
    if(abandoned.changes) db.prepare(`UPDATE patch_candidates SET status='draft' WHERE id=(
      SELECT p.id FROM patch_candidates p JOIN runs r ON r.id=p.run_id JOIN steps s ON s.id=r.step_id
      WHERE p.task_id=? AND p.status='superseded' AND r.result=p.id AND s.checkpoint='patch_revision'
      ORDER BY p.version DESC LIMIT 1)`).run(taskId)
    // Failed revisions leave the previous immutable candidate available for another attempt.
    const prior=db.prepare(`SELECT r.id,r.step_id FROM patch_candidates p
      JOIN runs r ON r.id=p.run_id JOIN steps s ON s.id=r.step_id
      WHERE p.task_id=? AND p.status='draft' AND r.status='cancelled' AND r.result=p.id
        AND r.stop_reason='patch_draft' AND s.checkpoint='patch_revision'`).get(taskId)
    if (prior) {
      db.prepare("UPDATE runs SET status='waiting' WHERE id=?").run(String(prior.id))
      db.prepare("UPDATE steps SET status='waiting',checkpoint='patch_draft' WHERE id=?").run(String(prior.step_id))
    }
    db.prepare("UPDATE tasks SET status = ?, version = ? WHERE id = ?").run(prior?'waiting':'failed',version,taskId)
    appendTaskEvent(db, taskId, 'run.failed', `Run ${runId} 失败：${reason}`)
    db.exec('COMMIT')
    return { taskId, version }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function recoverInterruptedRuns(db: DatabaseSync): void {
  db.prepare("UPDATE mcp_actions SET status='verify' WHERE status='intent'").run()
  const rows = db.prepare(`SELECT r.id, r.reason, s.checkpoint, t.workspace, t.goal,t.id AS task_id FROM runs r
    JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.status = 'running' AND t.status = 'running' ORDER BY r.rowid`).all()
  for (const row of rows) {
    const runId = String(row.id)
    const workspace = String(row.workspace)
    if (typeof row.reason === 'string' && row.reason.startsWith('approval:')) continue
    if (row.checkpoint === 'testing' || db.prepare('SELECT 1 FROM plan_work WHERE task_id=?').get(String(row.task_id))) {
      failRun(db,workspace,runId,'INTERRUPTED_RESULT_UNKNOWN')
      continue
    }
    if (typeof row.reason === 'string' && row.reason.startsWith('reply:')) {
      finishRun(db, workspace, runId)
    } else {
      try { waitForQuestion(db, workspace, runId, fixedQuestion(String(row.goal))) }
      catch (error) { failRun(db, workspace, runId, error instanceof Error ? error.message : 'UNKNOWN_EXECUTOR_FAILURE') }
    }
  }
}
