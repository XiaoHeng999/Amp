import type { ChatWorker } from "./conversations/worker.js"
import { handleConversation } from './api/conversations.js'
import { realpath } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { ModelConfig } from './config.js'
import { send, taskHeader } from './api/http.js'
import { handleCommand } from './api/commands.js'
import { handleQuery } from './api/queries.js'

export async function handleTaskApi(db: DatabaseSync, request: IncomingMessage, response: ServerResponse, token?: string, workspaceRoot?: string, modelConfig?: ModelConfig, modelCandidates: ModelConfig[] = [], roots?: ReadonlyMap<string,string>, chat?: ChatWorker): Promise<boolean> {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  if (url.pathname !== '/conversations' && url.pathname !== '/commands' && url.pathname !== '/tasks' && !url.pathname.startsWith('/tasks/') && !url.pathname.startsWith('/actions/') && !url.pathname.startsWith('/artifacts/') && !url.pathname.startsWith('/preview-jobs/') && !url.pathname.startsWith('/pcb-deliveries/')) return false
  if (token && request.headers.authorization !== `Bearer ${token}`) { send(response, 401, { code: 'UNAUTHORIZED' }); return true }
  const key = taskHeader(request, 'x-amp-workspace')
  if (!key) { send(response, 400, { code: 'INVALID_WORKSPACE' }); return true }
  const workspace = roots ? roots.get(key) : key
  if (!workspace || (roots && await realpath(workspace).catch(() => null) !== workspace)) {
    send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' })
    return true
  }
  const root = roots ? workspace : workspaceRoot
  if (url.pathname === '/conversations') return handleConversation(db,workspace,request,response,modelConfig ? [modelConfig,...modelCandidates] : modelCandidates,chat,root)
  if (url.pathname === '/commands') {
    return handleCommand(db, request, response, workspace, root, modelConfig, modelCandidates)
  }
  return handleQuery(db, request, response, workspace, root, url)
}
