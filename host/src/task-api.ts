import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { createTask, getEvents, getTask, TaskConflictError } from './tasks/task-service.js'

function send(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status).end(JSON.stringify(data))
}

function workspaceOf(request: IncomingMessage): string | null {
  const value = request.headers['x-amp-workspace']
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > 16384) throw new Error('Request too large')
  }
  return JSON.parse(body) as unknown
}

export async function handleTaskApi(db: DatabaseSync, request: IncomingMessage, response: ServerResponse, token?: string): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/commands' && !url.pathname.startsWith('/tasks/')) return false
  if (token && request.headers.authorization !== `Bearer ${token}`) { send(response, 401, { code: 'UNAUTHORIZED' }); return true }
  const workspace = workspaceOf(request)
  if (!workspace) { send(response, 400, { code: 'INVALID_WORKSPACE' }); return true }
  if (url.pathname === '/commands') {
    if (request.method !== 'POST') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
    let input: unknown
    try { input = await readJson(request) } catch { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
    if (typeof input !== 'object' || input === null || !('version' in input) || input.version !== 1) { send(response, 400, { code: 'UNSUPPORTED_VERSION' }); return true }
    if (!('command' in input) || input.command !== 'task.create' || !('requestId' in input) || typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 200 || !('goal' in input) || typeof input.goal !== 'string' || !input.goal.trim() || input.goal.length > 10000) { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
    try { send(response, 200, createTask(db, workspace, input.requestId, input.goal)) }
    catch (error) { if (error instanceof TaskConflictError) send(response, 409, { code: error.code }); else throw error }
    return true
  }
  const match = /^\/tasks\/([0-9a-f-]{36})(\/events)?$/.exec(url.pathname)
  if (!match || request.method !== 'GET') { send(response, 404, { code: 'NOT_FOUND' }); return true }
  const taskId = match[1]
  if (!taskId) { send(response, 404, { code: 'NOT_FOUND' }); return true }
  if (match[2]) {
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
