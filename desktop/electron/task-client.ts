import { createHash } from 'node:crypto'
import { parseCreateResult, parseEvents, parseTask, type ActionView, type ArtifactDetail, type ArtifactView, type BrowserResultView, type CodingTestReportView, type CreateResult, type CuaObservationView, type PcbDeliveryView, type PreviewJobView, type TaskEvent, type TaskSnapshot, type WaitingQuestion } from '../shared/task-types'

async function requestHost(url: string, workspace: string, token: string, path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${url}${path}`, { ...init, headers: { 'x-amp-workspace': workspace, authorization: `Bearer ${token}`, ...init?.headers } })
  const body: unknown = await response.json()
  if (!response.ok) {
    if (response.status === 404 && path !== '/conversations') return null
    if (typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string') throw new Error(body.code)
    throw new Error(`Host request failed: ${response.status}`)
  }
  return body
}

export async function createRemoteTask(url: string, workspace: string, token: string, goal: string, requestId: string): Promise<CreateResult> {
  return parseCreateResult(await requestHost(url, workspace, token, '/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, command: 'task.create', requestId, goal }) }))
}

export async function sendRemoteCommand(url: string, workspace: string, token: string, command: string, fields: Record<string, string>): Promise<unknown> {
  return requestHost(url, workspace, token, '/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-amp-user': 'desktop-user' }, body: JSON.stringify({ version: 1, command, requestId: crypto.randomUUID(), ...fields }) })
}

export async function getRemoteTask(url: string, workspace: string, token: string, taskId: string): Promise<TaskSnapshot | null> {
  const body = await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}`)
  if (body === null) return null
  if (typeof body !== 'object' || body === null || !('task' in body)) throw new Error('Invalid task response')
  return parseTask(body.task)
}

export async function listRemoteTasks(url: string, workspace: string, token: string): Promise<TaskSnapshot[]> {
  const body = await requestHost(url, workspace, token, '/tasks')
  if (typeof body !== 'object' || body === null || !('tasks' in body) || !Array.isArray(body.tasks)) throw new Error('Invalid task list')
  return body.tasks.map(parseTask)
}

export async function getRemoteEvents(url: string, workspace: string, token: string, taskId: string, afterSeq: number): Promise<TaskEvent[]> {
  const body = await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/events?after=${afterSeq}`)
  if (typeof body !== 'object' || body === null || !('events' in body)) throw new Error('Invalid event response')
  return parseEvents(body.events)
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid Host response')
  return value as Record<string, unknown>
}

export async function getRemoteQuestions(url: string, workspace: string, token: string, taskId: string): Promise<WaitingQuestion[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/questions`))
  if (!Array.isArray(body.questions)) throw new Error('Invalid questions')
  return body.questions.map((value: unknown) => {
    const item = object(value)
    if (typeof item.id !== 'string' || typeof item.text !== 'string') throw new Error('Invalid question')
    return { id: item.id, text: item.text }
  })
}

export async function getRemoteAction(url: string, workspace: string, token: string, actionId: string): Promise<ActionView | null> {
  const value = await requestHost(url, workspace, token, `/actions/${encodeURIComponent(actionId)}`)
  if (value === null) return null
  const item = object(value)
  const original = object(item.original)
  const proposed = object(item.proposed)
  if (typeof item.actionId !== 'string' || typeof item.taskId !== 'string' || typeof item.target !== 'string' || typeof item.status !== 'string' || typeof item.attemptCount !== 'number' || !(item.result === null || typeof item.result === 'string') || typeof original.kind !== 'string' || typeof original.digest !== 'string' || !(original.base64 === null || typeof original.base64 === 'string') || typeof proposed.digest !== 'string' || !(proposed.base64 === null || typeof proposed.base64 === 'string')) throw new Error('Invalid action')
  if (item.status === 'pending') {
    const digest = (value: string) => createHash('sha256').update('bytes\0').update(Buffer.from(value, 'base64')).digest('hex')
    const originalDigest = original.kind === 'missing' && original.base64 === null ? createHash('sha256').update('missing').digest('hex')
      : original.kind === 'bytes' && typeof original.base64 === 'string' ? digest(original.base64) : null
    if (originalDigest !== original.digest || typeof proposed.base64 !== 'string' || digest(proposed.base64) !== proposed.digest) throw new Error('审批快照校验失败')
  }
  return { actionId: item.actionId, taskId: item.taskId, target: item.target, status: item.status, result: item.result, attemptCount: item.attemptCount, original: { kind: original.kind, digest: original.digest, base64: original.base64 }, proposed: { digest: proposed.digest, base64: proposed.base64 } }
}

export async function getRemoteActionPreview(url: string, workspace: string, token: string, actionId: string): Promise<string> {
  const item = object(await requestHost(url, workspace, token, `/actions/${encodeURIComponent(actionId)}/preview`))
  if (typeof item.diff !== 'string') throw new Error('Invalid preview')
  return item.diff
}

export async function listRemoteArtifacts(url: string, workspace: string, token: string, taskId: string): Promise<ArtifactView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/artifacts`))
  if (!Array.isArray(body.artifacts)) throw new Error('Invalid artifacts')
  return body.artifacts.map((value: unknown) => {
    const item = object(value)
    for (const key of ['id', 'taskId', 'stepId', 'runId', 'actionId', 'target', 'originalId', 'actualId', 'createdAt']) if (typeof item[key] !== 'string') throw new Error('Invalid artifact')
    if (typeof item.version !== 'number') throw new Error('Invalid artifact')
    return item as unknown as ArtifactView
  })
}

export async function listRemotePreviews(url: string, workspace: string, token: string, taskId: string): Promise<PreviewJobView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/previews`))
  if (!Array.isArray(body.previews)) throw new Error('Invalid previews')
  return body.previews.map((value: unknown) => {
    const item = object(value)
    if (typeof item.id !== 'string' || typeof item.projectVersion !== 'number' || typeof item.status !== 'string' || !(item.resultId === null || typeof item.resultId === 'string') || !(item.error === null || typeof item.error === 'string')) throw new Error('Invalid preview')
    return { id: item.id, projectVersion: item.projectVersion, status: item.status, resultId: item.resultId, error: item.error }
  })
}

export async function getRemotePreviewImage(url: string, workspace: string, token: string, jobId: string): Promise<string> {
  const item = object(await requestHost(url, workspace, token, `/preview-jobs/${encodeURIComponent(jobId)}/image`))
  if (typeof item.base64 !== 'string' || !item.base64.startsWith('iVBORw0KGgo')) throw new Error('Invalid PNG preview')
  return item.base64
}

export async function getRemotePreviewProject(url: string, workspace: string, token: string, jobId: string): Promise<{ projectVersion: number; bytes: Buffer }> {
  const item = object(await requestHost(url, workspace, token, `/preview-jobs/${encodeURIComponent(jobId)}/project`))
  if (typeof item.projectVersion !== 'number' || typeof item.base64 !== 'string') throw new Error('Invalid preview project')
  return { projectVersion: item.projectVersion, bytes: Buffer.from(item.base64, 'base64') }
}

export async function listRemoteTestReports(url: string, workspace: string, token: string, taskId: string): Promise<CodingTestReportView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/test-reports`))
  if (!Array.isArray(body.reports)) throw new Error('Invalid test reports')
  return body.reports.map((value: unknown) => {
    const item = object(value)
    if (typeof item.id !== 'string' || typeof item.taskId !== 'string' || typeof item.changeSetId !== 'string' || !(item.exitCode === null || typeof item.exitCode === 'number') || typeof item.stdout !== 'string' || typeof item.stderr !== 'string' || typeof item.diff !== 'string' || !Array.isArray(item.failures) || item.failures.some((failure: unknown) => typeof failure !== 'string')) throw new Error('Invalid test report')
    return { id: item.id, taskId: item.taskId, changeSetId: item.changeSetId, exitCode: item.exitCode, stdout: item.stdout, stderr: item.stderr, diff: item.diff, failures: item.failures as string[] }
  })
}

export async function listRemoteBrowserResults(url: string, workspace: string, token: string, taskId: string): Promise<BrowserResultView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/browser-results`))
  if (!Array.isArray(body.results)) throw new Error('Invalid browser results')
  return body.results.map((value: unknown) => {
    const item = object(value)
    for (const key of ['id', 'taskId', 'sourceUrl', 'resultUrl', 'screenshotId', 'base64']) if (typeof item[key] !== 'string') throw new Error('Invalid browser result')
    return item as unknown as BrowserResultView
  })
}

export async function listRemoteCuaObservations(url: string, workspace: string, token: string, taskId: string): Promise<CuaObservationView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/cua-observations`))
  if (!Array.isArray(body.observations)) throw new Error('Invalid CUA observations')
  return body.observations.map((value: unknown) => {
    const item = object(value)
    for (const key of ['runId', 'windowId', 'windowTitle', 'beforeId', 'beforeBase64']) if (typeof item[key] !== 'string') throw new Error('Invalid CUA observation')
    if (!(item.afterId === null || typeof item.afterId === 'string') || !(item.afterBase64 === null || typeof item.afterBase64 === 'string')) throw new Error('Invalid CUA observation')
    return item as unknown as CuaObservationView
  })
}

function parsePcbDelivery(value: unknown): PcbDeliveryView {
  const item = object(value)
  if (typeof item.id !== 'string' || typeof item.taskId !== 'string' || typeof item.version !== 'number' || typeof item.previewBase64 !== 'string' || !Array.isArray(item.issues) || !Array.isArray(item.files)) throw new Error('Invalid PCB delivery')
  const issues = item.issues.map((value: unknown) => { const issue = object(value); if (typeof issue.code !== 'string' || typeof issue.detail !== 'string') throw new Error('Invalid PCB issue'); return { code: issue.code, detail: issue.detail } })
  const files = item.files.map((value: unknown) => { const file = object(value); if (typeof file.name !== 'string' || typeof file.base64 !== 'string') throw new Error('Invalid PCB file'); return { name: file.name, base64: file.base64 } })
  return { id: item.id, taskId: item.taskId, version: item.version, previewBase64: item.previewBase64, issues, files }
}

export async function listRemotePcbDeliveries(url: string, workspace: string, token: string, taskId: string): Promise<PcbDeliveryView[]> {
  const body = object(await requestHost(url, workspace, token, `/tasks/${encodeURIComponent(taskId)}/pcb-deliveries`))
  if (!Array.isArray(body.deliveries)) throw new Error('Invalid PCB deliveries')
  return body.deliveries.map(parsePcbDelivery)
}

export async function getRemotePcbDelivery(url: string, workspace: string, token: string, id: string): Promise<PcbDeliveryView> {
  return parsePcbDelivery(await requestHost(url, workspace, token, `/pcb-deliveries/${encodeURIComponent(id)}`))
}

export async function getRemoteArtifact(url: string, workspace: string, token: string, artifactId: string): Promise<ArtifactDetail | null> {
  const value = await requestHost(url, workspace, token, `/artifacts/${encodeURIComponent(artifactId)}`)
  if (value === null) return null
  const item = object(value)
  const original = object(item.original)
  const actual = object(item.actual)
  if (typeof item.id !== 'string' || typeof item.diff !== 'string' || typeof original.kind !== 'string' || typeof original.digest !== 'string' || !(original.base64 === null || typeof original.base64 === 'string') || typeof actual.digest !== 'string' || typeof actual.base64 !== 'string') throw new Error('Invalid artifact detail')
  return item as unknown as ArtifactDetail
}

export async function getRemoteArtifactFile(url: string, workspace: string, token: string, artifactId: string): Promise<{ name: string; bytes: Buffer }> {
  const item = object(await requestHost(url, workspace, token, `/artifacts/${encodeURIComponent(artifactId)}/file`))
  if (typeof item.name !== 'string' || typeof item.base64 !== 'string') throw new Error('Invalid artifact file')
  return { name: item.name, bytes: Buffer.from(item.base64, 'base64') }
}

export async function getRemotePending(url: string, workspace: string, token: string, taskId: string) {
  const item = object(await requestHost(url, workspace, token, '/tasks/' + encodeURIComponent(taskId) + '/pending'))
  function valid(value: unknown): value is string {
    return typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)
  }
  function ids(value: unknown): string[] {
    if (!Array.isArray(value) || !value.every(valid)) throw new Error('Invalid pending references')
    return value
  }
  if (item.taskId !== taskId || typeof item.taskVersion !== 'number' || !Number.isSafeInteger(item.taskVersion) ||
      !(item.latestActionId === null || valid(item.latestActionId))) throw new Error('Invalid pending task')
  return { taskId, taskVersion: item.taskVersion, latestActionId: item.latestActionId, actionIds: ids(item.actionIds), questionIds: ids(item.questionIds) }
}

export function requestConversation(url:string, workspace:string, token:string, request:unknown): Promise<unknown> {
  return requestHost(url,workspace,token,'/conversations',{
    method:'POST', headers:{'Content-Type':'application/json','x-amp-user':'desktop-user'}, body:JSON.stringify(request), signal:AbortSignal.timeout(15000),
  })
}
