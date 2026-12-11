import { parseCreateResult, parseEvents, parseTask, type CreateResult, type TaskEvent, type TaskSnapshot } from '../shared/task-types'

async function requestHost(url: string, workspace: string, token: string, path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(`${url}${path}`, { ...init, headers: { 'x-amp-workspace': workspace, authorization: `Bearer ${token}`, ...init?.headers } })
  const body: unknown = await response.json()
  if (!response.ok) {
    if (response.status === 404) return null
    if (typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string') throw new Error(body.code)
    throw new Error(`Host request failed: ${response.status}`)
  }
  return body
}

export async function createRemoteTask(url: string, workspace: string, token: string, goal: string, requestId: string): Promise<CreateResult> {
  return parseCreateResult(await requestHost(url, workspace, token, '/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: 1, command: 'task.create', requestId, goal }) }))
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
