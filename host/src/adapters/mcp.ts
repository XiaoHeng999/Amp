export interface McpToolDefinition { name: string; parameters: Record<string, 'string' | 'number' | 'boolean'>; write: boolean }
export interface McpServer {
  listTools: () => Promise<McpToolDefinition[]>
  callTool: (name: string, input: Record<string, unknown>) => Promise<unknown>
}
export interface McpConnection { id: string; server: McpServer }

export async function connectMcpServer(id: string, credentialRef: string, connector: (credential: string) => Promise<McpServer>, environment: Record<string, string | undefined>, log: (message: string) => void): Promise<McpConnection> {
  if (!/^[a-z][a-z0-9-]*$/.test(id) || !/^[A-Z][A-Z0-9_]*$/.test(credentialRef)) throw new Error('INVALID_MCP_CONFIG')
  const credential = environment[credentialRef]
  if (!credential) throw new Error('MISSING_MCP_CREDENTIAL')
  const server = await connector(credential)
  log(`MCP server ${id} connected`)
  return { id, server }
}
import type { ToolCatalog } from '../tools/catalog.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'


export async function registerMcpTools(catalog: ToolCatalog, connections: McpConnection[]): Promise<string[]> {
  const ids: string[] = []
  for (const connection of connections) {
    for (const tool of await connection.server.listTools()) {
      if (!/^[a-z][a-z0-9_-]*$/.test(tool.name)) throw new Error('INVALID_MCP_TOOL_NAME')
      const id = `mcp.${connection.id}.${tool.name}`
      catalog.register({ id, parameters: tool.parameters, permission: tool.write ? 'write' : 'read', environment: 'mcp', execute: input => connection.server.callTool(tool.name, input) })
      ids.push(id)
    }
  }
  return ids
}

export async function refreshMcpTools(catalog: ToolCatalog, connection: McpConnection): Promise<string[]> {
  catalog.removeByPrefix(`mcp.${connection.id}.`)
  return await registerMcpTools(catalog, [connection])
}

export type McpInvocation = { status: 'completed'; result: unknown } | { status: 'pending'; actionId: string }

export async function invokeMcpTool(db: DatabaseSync, catalog: ToolCatalog, workspace: string, taskId: string, runId: string, toolId: string, input: Record<string, unknown>, approver: string, currentPermissions: () => ReadonlySet<string>): Promise<McpInvocation> {
  const run = db.prepare(`SELECT 1 FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.id = ? AND t.workspace = ? AND r.status = 'running'`).get(runId, taskId, workspace)
  if (!run) throw new Error('RUN_NOT_ACTIVE')
  const tool = catalog.assertExecutable(toolId, input, currentPermissions, 'mcp')
  if (tool.permission !== 'write') {
    const result = await catalog.execute(toolId, input, currentPermissions, 'mcp')
    appendTaskEvent(db, taskId, 'mcp.read', `Run ${runId} 调用 ${toolId}`)
    return { status: 'completed', result }
  }
  if (!approver.trim()) throw new Error('INVALID_APPROVER')
  const actionId = randomUUID()
  db.prepare("INSERT INTO mcp_actions (id, task_id, run_id, tool_id, input_json, schema_json, approver, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')").run(actionId, taskId, runId, toolId, JSON.stringify(input), JSON.stringify(tool.parameters), approver)
  appendTaskEvent(db, taskId, 'mcp.pending', `动作 ${actionId} 等待审批：${toolId}`)
  return { status: 'pending', actionId }
}

export async function approveMcpAction(db: DatabaseSync, catalog: ToolCatalog, workspace: string, actionId: string, actor: string, currentPermissions: () => ReadonlySet<string>, timeoutMs = 30_000): Promise<unknown> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('INVALID_MCP_TIMEOUT')
  const row = db.prepare(`SELECT a.* FROM mcp_actions a JOIN tasks t ON t.id = a.task_id
    WHERE a.id = ? AND t.workspace = ?`).get(actionId, workspace)
  if (!row) throw new Error('MCP_ACTION_NOT_FOUND')
  if (row.status !== 'pending') throw new Error('MCP_ACTION_NOT_PENDING')
  if (row.approver !== actor) throw new Error('FORBIDDEN_APPROVER')
  const input: unknown = JSON.parse(String(row.input_json))
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('INVALID_MCP_ACTION')
  const args: Record<string, unknown> = Object.fromEntries(Object.entries(input))
  const toolId = String(row.tool_id)
  const tool = catalog.assertExecutable(toolId, args, currentPermissions, 'mcp')
  if (tool.permission !== 'write' || JSON.stringify(tool.parameters) !== row.schema_json) throw new Error('MCP_SCHEMA_CHANGED')
  db.prepare("UPDATE mcp_actions SET status = 'intent' WHERE id = ? AND status = 'pending'").run(actionId)
  try {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('MCP_TIMEOUT')) }, timeoutMs) })
    let result: unknown
    try { result = await Promise.race([catalog.execute(toolId, args, currentPermissions, 'mcp'), timeout]) }
    finally { if (timer) clearTimeout(timer) }
    db.prepare("UPDATE mcp_actions SET status = 'completed', result_json = ? WHERE id = ?").run(JSON.stringify(result ?? null), actionId)
    appendTaskEvent(db, String(row.task_id), 'mcp.completed', `动作 ${actionId} 已完成`)
    return result
  } catch (error) {
    db.prepare("UPDATE mcp_actions SET status = 'verify' WHERE id = ?").run(actionId)
    throw error
  }
}
