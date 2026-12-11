import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { createTask, getEvents, getTask, listTasks, TaskConflictError } from './tasks/task-service.js'
import { fixedQuestion } from './tasks/fixed-executor.js'
import { cancelTask, failRun, finishRun, getTaskRuns, getWaitingQuestions, replyToQuestion, startRun, waitForQuestion } from './tasks/resume-service.js'
import { approveAction, getAction, previewAction, proposeAction, rejectAction, type Action } from './tools/actions.js'
import { armWriteFault, consumeWriteFault } from './tools/faults.js'
import { realpathSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { runPi } from './pi-runner.js'
import type { ModelConfig } from './config.js'
import { selectModel } from './tasks/model-routing.js'
import { artifactBytes, getArtifact, listArtifacts } from './storage/artifacts.js'
import { getSnapshot } from './storage/snapshots.js'
import { getPreviewJob, listPreviewJobs } from './tasks/preview-jobs.js'
import { listCodingTestReports } from './tasks/coding-change-sets.js'
import { listBrowserResults } from './tasks/browser-results.js'
import { listCuaObservations } from './tasks/cua-observations.js'
import { listPcbDeliveries, type PcbDelivery } from './tasks/pcb-workflow.js'

function send(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status).end(JSON.stringify(data))
}

function workspaceOf(request: IncomingMessage): string | null {
  const value = request.headers['x-amp-workspace']
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null
}

function actorOf(request: IncomingMessage): string | null {
  const value = request.headers['x-amp-user']
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null
}

function actionPayload(action: Action): object {
  return {
    actionId: action.id, taskId: action.taskId, target: action.target,
    original: { kind: action.original.kind, digest: action.original.id, base64: action.original.bytes?.toString('base64') ?? null },
    proposed: { digest: action.proposed.id, base64: action.proposed.bytes?.toString('base64') ?? null },
    status: action.status, result: action.result, attemptCount: action.attemptCount, expiresAt: action.expiresAt,
  }
}

function pcbPayload(delivery: PcbDelivery): object {
  return { id: delivery.id, taskId: delivery.taskId, version: delivery.version, previewBase64: delivery.preview.toString('base64'), issues: delivery.issues, files: delivery.files.map(file => ({ name: file.name, base64: file.bytes.toString('base64') })) }
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > 16384) throw new Error('Request too large')
  }
  return JSON.parse(body) as unknown
}

function workspaceAllowed(workspace: string, root: string | undefined): boolean {
  if (!root) return false
  try {
    const base = realpathSync(root)
    const path = realpathSync(workspace)
    const part = relative(base, path)
    return part === '' || (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part))
  } catch { return false }
}

export async function handleTaskApi(db: DatabaseSync, request: IncomingMessage, response: ServerResponse, token?: string, workspaceRoot?: string, modelConfig?: ModelConfig, modelCandidates: ModelConfig[] = []): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/commands' && url.pathname !== '/tasks' && !url.pathname.startsWith('/tasks/') && !url.pathname.startsWith('/actions/') && !url.pathname.startsWith('/artifacts/') && !url.pathname.startsWith('/preview-jobs/') && !url.pathname.startsWith('/pcb-deliveries/')) return false
  if (token && request.headers.authorization !== `Bearer ${token}`) { send(response, 401, { code: 'UNAUTHORIZED' }); return true }
  const workspace = workspaceOf(request)
  if (!workspace) { send(response, 400, { code: 'INVALID_WORKSPACE' }); return true }
  const pcbMatch = /^\/pcb-deliveries\/([0-9a-f-]{36})$/.exec(url.pathname)
  if (pcbMatch) {
    if (request.method !== 'GET') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    const row = db.prepare('SELECT task_id FROM pcb_deliveries WHERE id = ?').get(pcbMatch[1] ?? '')
    const taskId = row ? String(row.task_id) : ''
    const delivery = taskId && getTask(db, workspace, taskId) ? listPcbDeliveries(db, taskId).find(item => item.id === pcbMatch[1]) : null
    if (!delivery) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, pcbPayload(delivery))
    return true
  }
  const previewProjectMatch = /^\/preview-jobs\/([0-9a-f-]{36})\/project$/.exec(url.pathname)
  if (previewProjectMatch) {
    if (request.method !== 'GET') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    const job = getPreviewJob(db, previewProjectMatch[1] ?? '')
    if (!job || !getTask(db, workspace, job.taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { jobId: job.id, projectVersion: job.projectVersion, inputId: job.inputId, base64: job.input.toString('base64') })
    return true
  }
  const artifactMatch = /^\/artifacts\/([0-9a-f-]{36})(\/file)?$/.exec(url.pathname)
  if (artifactMatch) {
    if (request.method !== 'GET') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    const artifact = getArtifact(db, artifactMatch[1] ?? '')
    if (!artifact || !getTask(db, workspace, artifact.taskId)) { send(response, 404, { code: 'NOT_FOUND' }); return true }
    const actual = getSnapshot(db, artifact.actualId)
    const original = getSnapshot(db, artifact.originalId)
    if (!actual?.bytes || !original) throw new Error('MISSING_SNAPSHOT')
    if (artifactMatch[2]) send(response, 200, { name: artifact.target, base64: artifactBytes(db, artifact).toString('base64') })
    else send(response, 200, { ...artifact, original: { kind: original.kind, digest: original.id, base64: original.bytes?.toString('base64') ?? null }, actual: { digest: actual.id, base64: actual.bytes.toString('base64') }, diff: previewAction({ original, proposed: actual, target: artifact.target }) })
    return true
  }
  if (url.pathname === '/tasks') {
    if (request.method !== 'GET') send(response, 405, { code: 'METHOD_NOT_ALLOWED' })
    else send(response, 200, { tasks: listTasks(db, workspace) })
    return true
  }
  if (url.pathname === '/commands') {
    if (request.method !== 'POST') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    let input: unknown
    try { input = await readJson(request) } catch { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
    if (typeof input !== 'object' || input === null || !('version' in input) || input.version !== 1) { send(response, 400, { code: 'UNSUPPORTED_VERSION' }); return true }
    if (!('command' in input) || !('requestId' in input) || typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 200) { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
    try {
      if (input.command === 'task.create' && 'goal' in input && typeof input.goal === 'string' && input.goal.trim() && input.goal.length <= 10000) {
        send(response, 200, createTask(db, workspace, input.requestId, input.goal))
      } else if (input.command === 'task.start' && 'taskId' in input && typeof input.taskId === 'string') {
        const task = getTask(db, workspace, input.taskId)
        if (!task) { send(response, 404, { code: 'NOT_FOUND' }); return true }
        const run = startRun(db, workspace, input.taskId, 'user_start')
        try {
          const fixture = /^fixture:write:([^:]+):([A-Za-z0-9+/]*={0,2})$/.exec(task.goal)
          if (fixture) {
            if (!workspaceAllowed(workspace, workspaceRoot)) throw new Error('WORKSPACE_NOT_ALLOWED')
            const target = fixture[1]
            const encoded = fixture[2]
            const actor = actorOf(request)
            if (!target || encoded === undefined || !actor || Buffer.from(encoded, 'base64').toString('base64') !== encoded) throw new Error('INVALID_FIXTURE')
            const action = proposeAction(db, workspace, run.runId, target, Buffer.from(encoded, 'base64'), actor, new Date(Date.now() + 3600000).toISOString())
            send(response, 200, { ...run, actionId: action.id, status: 'waiting' })
            return true
          }
          if (modelConfig || modelCandidates.length > 0 || 'requiredInputs' in input) {
            if (!workspaceAllowed(workspace, workspaceRoot)) throw new Error('WORKSPACE_NOT_ALLOWED')
            const actor = actorOf(request)
            if (!actor) throw new Error('INVALID_ACTOR')
            const requiredInputs = 'requiredInputs' in input ? input.requiredInputs : ['text']
            const requiredTurns = 'requiredTurns' in input ? input.requiredTurns : 1
            if (!Array.isArray(requiredInputs) || requiredInputs.length === 0 || requiredInputs.some(value => value !== 'text' && value !== 'image') || typeof requiredTurns !== 'number' || !Number.isSafeInteger(requiredTurns) || requiredTurns < 1) throw new Error('INVALID_MODEL_REQUIREMENTS')
            const requirements = { inputs: requiredInputs as ('text' | 'image')[], tools: true, turns: requiredTurns }
            const selection = selectModel([...(modelConfig ? [modelConfig] : []), ...modelCandidates], requirements)
            if (!selection.model) throw new Error(selection.reason)
            const fallback = [modelConfig, ...modelCandidates].find(candidate => candidate && candidate !== selection.model && selectModel([candidate], requirements).model)
            send(response, 200, { ...run, ...await runPi(db, workspace, run.taskId, run.runId, actor, selection.model, undefined, fallback) })
            return true
          }
          const waiting = waitForQuestion(db, workspace, run.runId, fixedQuestion(task.goal))
          send(response, 200, { ...run, questionId: waiting.questionId })
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'UNKNOWN_EXECUTOR_FAILURE'
          failRun(db, workspace, run.runId, reason)
          send(response, 200, { ...run, status: 'failed', reason })
        }
      } else if (input.command === 'task.reply' && 'questionId' in input && typeof input.questionId === 'string' && 'answer' in input && typeof input.answer === 'string' && input.answer.length <= 10000) {
        const run = replyToQuestion(db, workspace, input.requestId, input.questionId, input.answer)
        if (db.prepare('SELECT status FROM runs WHERE id = ?').get(run.runId)?.status === 'running') finishRun(db, workspace, run.runId)
        send(response, 200, run)
      } else if (input.command === 'task.cancel' && 'taskId' in input && typeof input.taskId === 'string') {
        send(response, 200, cancelTask(db, workspace, input.taskId))
      } else if (input.command === 'action.approve' && 'actionId' in input && typeof input.actionId === 'string') {
        if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
        const actor = actorOf(request)
        if (!actor) { send(response, 400, { code: 'INVALID_ACTOR' }); return true }
        const actionId = input.actionId
        const action = approveAction(db, workspace, actionId, actor, () => { if (consumeWriteFault(db, actionId)) process.exit(87) })
        send(response, 200, actionPayload(action))
      } else if (input.command === 'action.reject' && 'actionId' in input && typeof input.actionId === 'string') {
        if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
        const actor = actorOf(request)
        if (!actor) { send(response, 400, { code: 'INVALID_ACTOR' }); return true }
        send(response, 200, actionPayload(rejectAction(db, workspace, input.actionId, actor)))
      } else if (input.command === 'action.armFault' && 'actionId' in input && typeof input.actionId === 'string') {
        if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
        armWriteFault(db, workspace, input.actionId)
        send(response, 200, { armed: true })
      } else send(response, 400, { code: 'INVALID_REQUEST' })
    } catch (error) {
      if (error instanceof TaskConflictError) send(response, 409, { code: error.code })
      else if (error instanceof Error && ['REQUEST_CONFLICT', 'QUESTION_NOT_OPEN', 'TASK_NOT_READY', 'TASK_NOT_ACTIVE'].includes(error.message)) send(response, 409, { code: error.message })
      else if (error instanceof Error && ['ACTION_NOT_PENDING', 'FORBIDDEN_APPROVER', 'TARGET_BUSY', 'ACTION_CONFLICT'].includes(error.message)) send(response, 409, { code: error.message })
      else if (error instanceof Error && ['ACTION_NOT_FOUND'].includes(error.message)) send(response, 404, { code: error.message })
      else if (error instanceof Error && ['TEST_FAULTS_DISABLED'].includes(error.message)) send(response, 403, { code: error.message })
      else if (error instanceof Error && ['WORKSPACE_NOT_ALLOWED'].includes(error.message)) send(response, 403, { code: error.message })
      else if (error instanceof Error && error.message === 'TASK_NOT_FOUND') send(response, 404, { code: error.message })
      else throw error
    }
    return true
  }
  const actionMatch = /^\/actions\/([0-9a-f-]{36})(\/preview)?$/.exec(url.pathname)
  if (actionMatch) {
    if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
    if (request.method !== 'GET') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    const actionId = actionMatch[1]
    const action = actionId ? getAction(db, workspace, actionId) : null
    if (!action) send(response, 404, { code: 'NOT_FOUND' })
    else if (actionMatch[2]) send(response, 200, { actionId: action.id, diff: previewAction(action) })
    else send(response, 200, actionPayload(action))
    return true
  }
  const match = /^\/tasks\/([0-9a-f-]{36})(\/events|\/questions|\/runs|\/artifacts|\/previews|\/test-reports|\/browser-results|\/cua-observations|\/pcb-deliveries)?$/.exec(url.pathname)
  if (!match || request.method !== 'GET') { send(response, 404, { code: 'NOT_FOUND' }); return true }
  const taskId = match[1]
  if (!taskId) { send(response, 404, { code: 'NOT_FOUND' }); return true }
  if (match[2] === '/pcb-deliveries') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { deliveries: listPcbDeliveries(db, taskId).map(pcbPayload) })
  } else if (match[2] === '/cua-observations') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { observations: listCuaObservations(db, taskId).map(item => ({ runId: item.runId, windowId: item.windowId, windowTitle: item.windowTitle, beforeId: item.beforeId, beforeBase64: item.before.toString('base64'), afterId: item.afterId, afterBase64: item.after?.toString('base64') ?? null })) })
  } else if (match[2] === '/browser-results') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { results: listBrowserResults(db, taskId).map(result => ({ id: result.id, taskId, sourceUrl: result.sourceUrl, resultUrl: result.resultUrl, screenshotId: result.screenshotId, base64: result.screenshot.toString('base64') })) })
  } else if (match[2] === '/test-reports') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { reports: listCodingTestReports(db, workspace, taskId) })
  } else if (match[2] === '/previews') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { previews: listPreviewJobs(db, taskId).map(job => ({ id: job.id, projectVersion: job.projectVersion, status: job.status, resultId: job.resultId, error: job.error })) })
  } else if (match[2] === '/artifacts') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { artifacts: listArtifacts(db, taskId) })
  } else if (match[2] === '/runs') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { runs: getTaskRuns(db, workspace, taskId) })
  } else if (match[2] === '/questions') {
    if (!getTask(db, workspace, taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { questions: getWaitingQuestions(db, workspace, taskId) })
  } else if (match[2]) {
    const after = url.searchParams.get('after') ?? '0'
    if (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) { send(response, 400, { code: 'INVALID_CURSOR' }); return true }
    const events = getEvents(db, workspace, taskId, Number(after))
    if (!events) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { events })
  } else {
    const task = getTask(db, workspace, taskId)
    if (!task) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { task })
  }
  return true
}
