import type { IncomingMessage, ServerResponse } from 'node:http'
import { type Action } from '../tools/actions.js'
import { realpathSync } from 'node:fs'
import { isWithinRoot } from '../tools/file-tools.js'

export function send(response: ServerResponse, status: number, data: unknown): void {
  response.writeHead(status).end(JSON.stringify(data))
}

export function taskHeader(request: IncomingMessage, name: 'x-amp-workspace' | 'x-amp-user'): string | null {
  const value = request.headers[name]
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null
}

export function actionPayload(action: Action): object {
  return {
    actionId: action.id, taskId: action.taskId, target: action.target,
    original: { kind: action.original.kind, digest: action.original.id, base64: action.original.bytes?.toString('base64') ?? null },
    proposed: { digest: action.proposed.id, base64: action.proposed.bytes?.toString('base64') ?? null },
    status: action.status, result: action.result, attemptCount: action.attemptCount, expiresAt: action.expiresAt,
  }
}

export function workspaceAllowed(workspace: string, root: string | undefined): boolean {
  if (!root) return false
  try {
    return isWithinRoot(realpathSync(root), realpathSync(workspace))
  } catch { return false }
}
