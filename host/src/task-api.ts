import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { ModelConfig } from './config.js'
import { send, taskHeader } from './api/http.js'
import { handleCommand } from './api/commands.js'
import { handleQuery } from './api/queries.js'

export async function handleTaskApi(db: DatabaseSync, request: IncomingMessage, response: ServerResponse, token?: string, workspaceRoot?: string, modelConfig?: ModelConfig, modelCandidates: ModelConfig[] = []): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/commands' && url.pathname !== '/tasks' && !url.pathname.startsWith('/tasks/') && !url.pathname.startsWith('/actions/') && !url.pathname.startsWith('/artifacts/') && !url.pathname.startsWith('/preview-jobs/') && !url.pathname.startsWith('/pcb-deliveries/')) return false
  if (token && request.headers.authorization !== `Bearer ${token}`) { send(response, 401, { code: 'UNAUTHORIZED' }); return true }
  const workspace = taskHeader(request, 'x-amp-workspace')
  if (!workspace) { send(response, 400, { code: 'INVALID_WORKSPACE' }); return true }
  if (url.pathname === '/commands') {
    return handleCommand(db, request, response, workspace, workspaceRoot, modelConfig, modelCandidates)
  }
  return handleQuery(db, request, response, workspace, workspaceRoot, url)
}
