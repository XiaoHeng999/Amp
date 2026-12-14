import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { getEvents, getTask, listTasks } from '../tasks/task-service.js'
import { getTaskRuns, getWaitingQuestions } from '../tasks/resume-service.js'
import { getAction, previewAction } from '../tools/actions.js'
import { artifactBytes, getArtifact, listArtifacts } from '../storage/artifacts.js'
import { getSnapshot } from '../storage/snapshots.js'
import { getPreviewJob, listPreviewJobs } from '../domains/preview-jobs.js'
import { listCodingTestReports } from '../domains/coding/coding-change-sets.js'
import { listBrowserResults } from '../domains/browser/browser-results.js'
import { listCuaObservations } from '../domains/cua/cua-observations.js'
import { listPcbDeliveries, type PcbDelivery } from '../domains/pcb/pcb-workflow.js'
import { send, actionPayload, workspaceAllowed } from './http.js'

function pcbPayload(delivery: PcbDelivery): object {
  return { id: delivery.id, taskId: delivery.taskId, version: delivery.version, previewBase64: delivery.preview.toString('base64'), issues: delivery.issues, files: delivery.files.map(file => ({ name: file.name, base64: file.bytes.toString('base64') })) }
}

export function handleQuery(db: DatabaseSync, request: IncomingMessage, response: ServerResponse, workspace: string, workspaceRoot: string | undefined, url: URL): boolean {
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
  const previewProjectMatch = /^\/preview-jobs\/([0-9a-f-]{36})\/(project|image)$/.exec(url.pathname)
  if (previewProjectMatch) {
    if (request.method !== 'GET') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    const job = getPreviewJob(db, previewProjectMatch[1] ?? '')
    if (!job || !getTask(db, workspace, job.taskId)) send(response, 404, { code: 'NOT_FOUND' })
    else if (previewProjectMatch[2] === 'image') {
      const bytes = job.resultId && getSnapshot(db, job.resultId)?.bytes
      if (!bytes) send(response, 404, { code: 'NOT_FOUND' })
      else send(response, 200, { base64: bytes.toString('base64') })
    } else send(response, 200, { jobId: job.id, projectVersion: job.projectVersion, inputId: job.inputId, base64: job.input.toString('base64') })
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
  const match = /^\/tasks\/([0-9a-f-]{36})(\/pending|\/events|\/questions|\/runs|\/artifacts|\/previews|\/test-reports|\/browser-results|\/cua-observations|\/pcb-deliveries)?$/.exec(url.pathname)
  if (!match || request.method !== 'GET') { send(response, 404, { code: 'NOT_FOUND' }); return true }
  const taskId = match[1]
  if (!taskId) { send(response, 404, { code: 'NOT_FOUND' }); return true }
  const task = getTask(db, workspace, taskId)
  if (!task) { send(response, 404, { code: 'NOT_FOUND' }); return true }
  if (match[2] === '/pending') {
    const current = task
    const latest = db.prepare('SELECT id, status, task_version FROM actions WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(taskId)
    const waiting = current.status === 'waiting'
    const pending = waiting && latest?.status === 'pending' && latest.task_version === current.version
    send(response, 200, {
      taskId, taskVersion: current.version, latestActionId: latest?.id ?? null,
      actionIds: pending ? [latest.id] : [],
      questionIds: waiting ? getWaitingQuestions(db, workspace, taskId).map(question => question.id) : [],
    })
  } else if (match[2] === '/pcb-deliveries') {
    send(response, 200, { deliveries: listPcbDeliveries(db, taskId).map(pcbPayload) })
  } else if (match[2] === '/cua-observations') {
    send(response, 200, { observations: listCuaObservations(db, taskId).map(item => ({ runId: item.runId, windowId: item.windowId, windowTitle: item.windowTitle, beforeId: item.beforeId, beforeBase64: item.before.toString('base64'), afterId: item.afterId, afterBase64: item.after?.toString('base64') ?? null })) })
  } else if (match[2] === '/browser-results') {
    send(response, 200, { results: listBrowserResults(db, taskId).map(result => ({ id: result.id, taskId, sourceUrl: result.sourceUrl, resultUrl: result.resultUrl, screenshotId: result.screenshotId, base64: result.screenshot.toString('base64') })) })
  } else if (match[2] === '/test-reports') {
    send(response, 200, { reports: listCodingTestReports(db, workspace, taskId) })
  } else if (match[2] === '/previews') {
    send(response, 200, { previews: listPreviewJobs(db, taskId) })
  } else if (match[2] === '/artifacts') {
    send(response, 200, { artifacts: listArtifacts(db, taskId) })
  } else if (match[2] === '/runs') {
    send(response, 200, { runs: getTaskRuns(db, workspace, taskId) })
  } else if (match[2] === '/questions') {
    send(response, 200, { questions: getWaitingQuestions(db, workspace, taskId) })
  } else if (match[2]) {
    const after = url.searchParams.get('after') ?? '0'
    if (!/^\d+$/.test(after) || !Number.isSafeInteger(Number(after))) { send(response, 400, { code: 'INVALID_CURSOR' }); return true }
    const events = getEvents(db, workspace, taskId, Number(after))
    if (!events) send(response, 404, { code: 'NOT_FOUND' })
    else send(response, 200, { events })
  } else {
    send(response, 200, { task })
  }
  return true
}
