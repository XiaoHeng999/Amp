import { appendTaskEvent } from '../../storage/task-events.js'
import { randomUUID } from 'node:crypto'
import { runProcess } from '../process.js'
import { registerActiveModel } from '../../tasks/active-models.js'
import type { DatabaseSync } from 'node:sqlite'
import { captureOriginal, getSnapshot, saveBytes, type Snapshot } from '../../storage/snapshots.js'
import { resolveWorkspaceTarget, writeWorkspaceFile } from '../../tools/file-tools.js'
import { previewAction } from '../../tools/actions.js'
import { getPageRequirement, type PageRequirement } from '../browser/page-requirements.js'

export interface CodingFile { target: string; original: Snapshot; proposed: Snapshot; status: string; actual: Snapshot | null }
export interface CodingChangeSet { id: string; taskId: string; runId: string; status: string; approvedBy: string | null; files: CodingFile[] }

export function createCodingChangeSet(db: DatabaseSync, workspace: string, runId: string, files: { target: string; proposed: Buffer; expectedOriginal?: Buffer }[], sourcePageId?: string): CodingChangeSet {
  if (files.length === 0 || new Set(files.map(file => file.target)).size !== files.length) throw new Error('INVALID_CHANGE_SET')
  for (const file of files) resolveWorkspaceTarget(workspace, file.target)
  db.exec('BEGIN IMMEDIATE')
  try {
    const run = db.prepare(`SELECT r.status, s.task_id FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
    if (!run || run.status !== 'running') throw new Error('RUN_NOT_ACTIVE')
    if (sourcePageId && getPageRequirement(db, sourcePageId)?.taskId !== String(run.task_id)) throw new Error('SOURCE_PAGE_TASK_MISMATCH')
    const id = randomUUID()
    db.prepare("INSERT INTO coding_change_sets (id, task_id, run_id, status, created_at) VALUES (?, ?, ?, 'proposed', ?)").run(id, String(run.task_id), runId, new Date().toISOString())
    files.forEach((file, ordinal) => {
      const original = captureOriginal(db, workspace, file.target)
      if (file.expectedOriginal && !original.bytes?.equals(file.expectedOriginal)) throw new Error('STALE_PATCH_BASE')
      const proposed = saveBytes(db, file.proposed)
      db.prepare("INSERT INTO coding_change_files (change_set_id, ordinal, target, original_id, proposed_id, status) VALUES (?, ?, ?, ?, ?, 'pending')").run(id, ordinal, file.target, original.id, proposed.id)
    })
    if (sourcePageId) db.prepare('INSERT INTO coding_change_sources (change_set_id, page_id) VALUES (?, ?)').run(id, sourcePageId)
    db.exec('COMMIT')
    const set = getCodingChangeSet(db, workspace, id)
    if (!set) throw new Error('CHANGE_SET_NOT_FOUND')
    return set
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function traceCodingFileSource(db: DatabaseSync, workspace: string, changeSetId: string, target: string): PageRequirement | null {
  const set = getCodingChangeSet(db, workspace, changeSetId)
  if (!set || !set.files.some(file => file.target === target && file.status === 'completed' && file.actual?.bytes)) return null
  const row = db.prepare('SELECT page_id FROM coding_change_sources WHERE change_set_id = ?').get(changeSetId)
  return row ? getPageRequirement(db, String(row.page_id)) : null
}

export function getCodingChangeSet(db: DatabaseSync, workspace: string, id: string): CodingChangeSet | null {
  const row = db.prepare('SELECT c.* FROM coding_change_sets c JOIN tasks t ON t.id = c.task_id WHERE c.id = ? AND t.workspace = ?').get(id, workspace)
  if (!row) return null
  const files = db.prepare('SELECT * FROM coding_change_files WHERE change_set_id = ? ORDER BY ordinal').all(id).map(file => {
    const original = getSnapshot(db, String(file.original_id))
    const proposed = getSnapshot(db, String(file.proposed_id))
    const actual = file.actual_id === null ? null : getSnapshot(db, String(file.actual_id))
    if (!original || !proposed || (file.actual_id !== null && !actual)) throw new Error('MISSING_SNAPSHOT')
    return { target: String(file.target), original, proposed, status: String(file.status), actual }
  })
  return { id, taskId: String(row.task_id), runId: String(row.run_id), status: String(row.status), approvedBy: row.approved_by === null ? null : String(row.approved_by), files }
}

export function approveCodingChangeSet(db: DatabaseSync, workspace: string, id: string, actor: string): CodingChangeSet {
  if (!actor.trim()) throw new Error('INVALID_APPROVER')
  const set = getCodingChangeSet(db, workspace, id)
  if (!set) throw new Error('CHANGE_SET_NOT_FOUND')
  if (set.status !== 'proposed') throw new Error('CHANGE_SET_NOT_PROPOSED')
  db.prepare("UPDATE coding_change_sets SET status = 'approved', approved_by = ? WHERE id = ?").run(actor, id)
  return { ...set, status: 'approved', approvedBy: actor }
}

export function executeCodingChangeSet(db: DatabaseSync, workspace: string, id: string): CodingChangeSet {
  const set = getCodingChangeSet(db, workspace, id)
  if (!set) throw new Error('CHANGE_SET_NOT_FOUND')
  if (set.status !== 'approved') throw new Error('CHANGE_SET_NOT_APPROVED')
  for (const [ordinal, file] of set.files.entries()) {
    const before = captureOriginal(db, workspace, file.target)
    if (before.id !== file.original.id) {
      db.prepare("UPDATE coding_change_files SET status = 'conflict', actual_id = ? WHERE change_set_id = ? AND ordinal = ?").run(before.id, id, ordinal)
      db.prepare("UPDATE coding_change_sets SET status = 'conflict' WHERE id = ?").run(id)
      break
    }
    if (!file.proposed.bytes) throw new Error('MISSING_PROPOSED_BYTES')
    writeWorkspaceFile(workspace, file.target, file.proposed.bytes, file.original.kind === 'missing')
    const actual = captureOriginal(db, workspace, file.target)
    db.prepare("UPDATE coding_change_files SET status = 'completed', actual_id = ? WHERE change_set_id = ? AND ordinal = ?").run(actual.id, id, ordinal)
  }
  db.prepare("UPDATE coding_change_sets SET status = 'completed' WHERE id = ? AND status = 'approved'").run(id)
  const result = getCodingChangeSet(db, workspace, id)
  if (!result) throw new Error('CHANGE_SET_NOT_FOUND')
  return result
}

export interface CodingTestRun { id: string; changeSetId: string; exitCode: number | null; stdout: string; stderr: string; failures: string[] }
export interface CodingTestReport extends CodingTestRun { taskId: string; diff: string }

export async function runCodingProjectTests(db: DatabaseSync, workspace: string, changeSetId: string, config: { command: string; args: string[]; signal?: AbortSignal; timeoutMs?: number; env?: NodeJS.ProcessEnv }): Promise<CodingTestRun> {
  const set = getCodingChangeSet(db, workspace, changeSetId)
  if (!set) throw new Error('CHANGE_SET_NOT_FOUND')
  if (set.status !== 'completed' || set.files.some(file => file.status !== 'completed' || captureOriginal(db, workspace, file.target).id !== file.actual?.id)) throw new Error('PROJECT_VERSION_MISMATCH')
  const timeout = config.timeoutMs ?? 30000
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 600000) throw new Error('INVALID_TEST_TIMEOUT')
  if (!config.command || config.args.some(arg => typeof arg !== 'string')) throw new Error('INVALID_TEST_CONFIG')
  const claim=db.prepare(`UPDATE steps SET checkpoint='testing' WHERE id=(SELECT step_id FROM runs WHERE id=? AND status='running')
    AND status='running' AND coalesce(checkpoint,'')<>'testing'`).run(set.runId)
  if(!claim.changes) throw new Error('RUN_NOT_ACTIVE')
  const controller=new AbortController()
  const unregister=registerActiveModel(db,set.taskId,()=>controller.abort())
  const signal=config.signal?AbortSignal.any([config.signal,controller.signal]):controller.signal
  appendTaskEvent(db,set.taskId,'tests.started',`正在运行项目测试，限时 ${timeout / 1000} 秒`)
  const result=await runProcess(config.command,config.args,{cwd:workspace,timeout,env:{...(config.env ?? process.env),CI:'1'},signal})
    .catch((error:unknown)=>({status:null,stdout:'',stderr:'',error:error instanceof Error?error:new Error('TEST_FAILED')}))
    .finally(unregister)
  if(!db.prepare("SELECT 1 FROM runs WHERE id=? AND status='running'").get(set.runId)) throw new Error('RUN_NOT_ACTIVE')
  const stdout=result.stdout
  const stderr=[result.stderr,result.error?.message].filter(Boolean).join('\n')
  const failures = `${stdout}\n${stderr}`.split(/\r?\n/).map(line => line.trim()).filter(line => /^FAIL\b|^not ok\b/i.test(line))
  if (result.status !== 0 && !failures.length) {
    const lastLine = (stderr.trim() || stdout.trim()).split(/\r?\n/).at(-1)
    failures.push(lastLine?.slice(0, 500) || '未收到测试诊断信息')
  }
  const run: CodingTestRun = { id: randomUUID(), changeSetId, exitCode: result.status, stdout, stderr, failures }
  db.prepare('INSERT INTO coding_test_runs (id, change_set_id, command, args_json, exit_code, stdout, stderr, failures_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(run.id, changeSetId, config.command, JSON.stringify(config.args), run.exitCode, stdout, stderr, JSON.stringify(failures), new Date().toISOString())
  const passed = run.exitCode === 0
  const step = db.prepare('SELECT step_id FROM runs WHERE id = ?').get(set.runId)
  if (!step) throw new Error('RUN_NOT_FOUND')
  db.prepare('UPDATE steps SET status = ?, checkpoint = ? WHERE id = ?').run(passed ? 'completed' : 'failed', passed ? 'tests_passed' : 'test_needs_fix', String(step.step_id))
  db.prepare('UPDATE runs SET status = ?, ended_at = ?, result = ? WHERE id = ?').run(passed ? 'completed' : 'failed', new Date().toISOString(), `coding_test_report:${run.id}`, set.runId)
  db.prepare('UPDATE tasks SET status = ?, version = version + 1 WHERE id = ?').run(passed ? 'completed' : 'failed', set.taskId)
  appendTaskEvent(db,set.taskId,passed ? 'tests.passed' : 'tests.failed',
    passed ? '项目测试通过' : '项目测试未通过，请查看失败摘要')
  return run
}

type ReportFields = Pick<CodingTestReport, 'exitCode' | 'failures'>

function reportFields(row: { failures_json?: unknown; exit_code?: unknown }): ReportFields {
  let failures: unknown
  try { failures = JSON.parse(String(row.failures_json)) } catch { throw new Error('INVALID_TEST_REPORT') }
  if (!Array.isArray(failures) || failures.some(item => typeof item !== 'string')) throw new Error('INVALID_TEST_REPORT')
  return { exitCode: row.exit_code === null ? null : Number(row.exit_code), failures: failures as string[] }
}

export function listCodingTestReports(db: DatabaseSync, workspace: string, taskId: string): CodingTestReport[]
export function listCodingTestReports(db: DatabaseSync, workspace: string, taskId: string, view: 'latest-summary'): ReportFields[]
export function listCodingTestReports(db: DatabaseSync, workspace: string, taskId: string, view?: 'latest-summary') {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)) throw new Error('TASK_NOT_FOUND')
  const query = ' FROM coding_test_runs tr JOIN coding_change_sets cs ON cs.id = tr.change_set_id WHERE cs.task_id = ? ORDER BY tr.created_at DESC, tr.rowid DESC'
  if (view === 'latest-summary') {
    return db.prepare('SELECT tr.exit_code, tr.failures_json' + query + ' LIMIT 1').all(taskId).map(reportFields)
  }
  return db.prepare('SELECT tr.*' + query).all(taskId).map(row => {
    const set = getCodingChangeSet(db, workspace, String(row.change_set_id))
    if (!set) throw new Error('CHANGE_SET_NOT_FOUND')
    return { id: String(row.id), taskId, changeSetId: set.id, ...reportFields(row), stdout: String(row.stdout), stderr: String(row.stderr), diff: set.files.map(file => previewAction(file)).join('\n') }
  })
}
