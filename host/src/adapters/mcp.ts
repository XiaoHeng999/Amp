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
import { validToolId, type ToolCatalog } from '../tools/catalog.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'


export function mcpModelName(id: string) {
  const match = /^mcp\.([a-z][a-z0-9-]*)\.([a-z][a-z0-9_-]*)$/.exec(id)
  if (!match || !validToolId(id) || id.length > 64) throw new Error('INVALID_MCP_TOOL_NAME')
  // Server names cannot contain underscores, so the first separator is unambiguous.
  return 'mcp_' + match[1] + '_' + match[2]
}

type RemoteCall = (input: Record<string,unknown>) => Promise<unknown>
const approvedWrites = new WeakMap<object, RemoteCall>()

async function discover(connections: McpConnection[]) {
  const definitions = new Map<string, {parameters: McpToolDefinition['parameters']; write: boolean; call: RemoteCall}>()
  for (const {id:serverId,server} of connections) {
    if (!/^[a-z][a-z0-9-]*$/.test(serverId)) throw new Error('INVALID_MCP_CONFIG')
    for (const {name,parameters,write} of await server.listTools()) {
      const id = 'mcp.' + serverId + '.' + name
      if (typeof name !== 'string') throw new Error('INVALID_MCP_TOOL_NAME')
      mcpModelName(id)
      if (definitions.has(id)) throw new Error('DUPLICATE_TOOL_ID')
      if (typeof write !== 'boolean' || !parameters || Array.isArray(parameters) || typeof parameters !== 'object' ||
          Object.keys(parameters).length > 32 || Object.entries(parameters).some(([key,type]) =>
            !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(key) || ['constructor','prototype'].includes(key) ||
            !['string','number','boolean'].includes(type))) throw new Error('INVALID_MCP_DEFINITION')
      definitions.set(id,{parameters:{...parameters},write,call:server.callTool.bind(server,name)})
    }
  }
  return definitions
}

function install(catalog: ToolCatalog, definitions: Awaited<ReturnType<typeof discover>>) {
  for (const id of definitions.keys()) if (catalog.resolve(id)) throw new Error('DUPLICATE_TOOL_ID')
  for (const [id,{parameters,write,call}] of definitions) {
    catalog.register({ id, parameters, permission: write ? 'write' : 'read', environment: 'mcp',
      execute: write ? () => Promise.reject(new Error('MCP_APPROVAL_REQUIRED')) : call })
    const tool = catalog.resolve(id)
    if (write && tool) approvedWrites.set(tool,call)
  }
  return [...definitions.keys()]
}

export async function registerMcpTools(catalog: ToolCatalog, connections: McpConnection[]): Promise<string[]> {
  return install(catalog,await discover(connections))
}

export async function refreshMcpTools(catalog: ToolCatalog, connection: McpConnection): Promise<string[]> {
  const serverId = connection.id
  const definitions = await discover([connection])
  catalog.removeByPrefix('mcp.' + serverId + '.')
  return install(catalog,definitions)
}

export type McpInvocation = { status: 'completed'; result: unknown } | { status: 'pending'; actionId: string }

export async function invokeMcpTool(db: DatabaseSync, catalog: ToolCatalog, workspace: string, taskId: string, runId: string, toolId: string, input: Record<string, unknown>, approver: string, currentPermissions: () => ReadonlySet<string>, signal?: AbortSignal): Promise<McpInvocation> {
  const run = db.prepare(`SELECT 1 FROM runs r JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.id = ? AND t.workspace = ? AND r.status = 'running' AND t.status='running'`).get(runId, taskId, workspace)
  if (!run || signal?.aborted) throw new Error('RUN_NOT_ACTIVE')
  if (Buffer.byteLength(JSON.stringify(input))>8192) throw new Error('MCP_INPUT_LIMIT')
  const tool = catalog.assertExecutable(toolId, input, currentPermissions, 'mcp')
  if (tool.permission === 'read') {
    const deadline=AbortSignal.timeout(30000)
    const stop=signal ? AbortSignal.any([signal,deadline]) : deadline
    let result:unknown
    let abort:(()=>void) | undefined
    const cancelled=new Promise<never>((_,reject)=>{
      abort=()=>reject(new Error(deadline.aborted?'MCP_TIMEOUT':'RUN_NOT_ACTIVE'))
      stop.addEventListener('abort',abort,{once:true})
    })
    try {
      const remote=catalog.execute(toolId,input,currentPermissions,'mcp').catch(()=>{throw new Error('MCP_READ_FAILED')})
      result=await Promise.race([remote,cancelled])
    } finally { if (abort) stop.removeEventListener('abort',abort) }
    if (signal?.aborted) throw new Error('RUN_NOT_ACTIVE')
    if (catalog.resolve(toolId)!==tool || !currentPermissions().has('read')) throw new Error('TOOL_FORBIDDEN')
    appendTaskEvent(db, taskId, 'mcp.read', `Run ${runId} 调用 ${toolId}`)
    return { status: 'completed', result }
  }
  if (tool.permission!=='write') throw new Error('TOOL_FORBIDDEN')
  if (!approver.trim()) throw new Error('INVALID_APPROVER')
  const actionId = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    const claimed = db.prepare("UPDATE runs SET status='waiting',result='mcp_approval',stop_reason='approval' WHERE id=? AND status='running'").run(runId)
    if (!claimed.changes) throw new Error('RUN_NOT_ACTIVE')
    db.prepare("INSERT INTO mcp_actions (id, task_id, run_id, tool_id, input_json, schema_json, approver, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')").run(actionId, taskId, runId, toolId, JSON.stringify(input), JSON.stringify(tool.parameters), approver)
    db.prepare("UPDATE steps SET status='waiting',checkpoint='mcp_approval' WHERE id=(SELECT step_id FROM runs WHERE id=?)").run(runId)
    db.prepare("UPDATE tasks SET status='waiting',version=version+1 WHERE id=?").run(taskId)
    appendTaskEvent(db, taskId, 'mcp.pending', `动作 ${actionId} 等待审批：${toolId}`)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  return { status: 'pending', actionId }
}

export function reviewMcpAction(db: DatabaseSync, workspace: string, actionId: string, actor: string) {
  const row = db.prepare(`SELECT a.*,r.step_id FROM mcp_actions a JOIN tasks t ON t.id=a.task_id
    JOIN runs r ON r.id=a.run_id JOIN steps s ON s.id=r.step_id AND s.task_id=t.id
    WHERE a.id=? AND t.workspace=?`).get(actionId,workspace)
  if (!row) throw new Error('MCP_ACTION_NOT_FOUND')
  if (row.approver !== actor) throw new Error('FORBIDDEN_APPROVER')
  return {actionId,taskId:String(row.task_id),runId:String(row.run_id),stepId:String(row.step_id),
    toolId:String(row.tool_id),input:JSON.parse(String(row.input_json)) as unknown,
    schema:String(row.schema_json),status:String(row.status)}
}

function finishMcpAction(db: DatabaseSync, row: ReturnType<typeof reviewMcpAction>, status:'completed'|'rejected', result?:unknown) {
  const state = status==='completed'?'completed':'failed'
  db.exec('BEGIN IMMEDIATE')
  try {
    const changed=db.prepare('UPDATE mcp_actions SET status=?,result_json=? WHERE id=? AND status=?')
      .run(status,JSON.stringify(result??null),row.actionId,status==='completed'?'intent':'pending')
    if (!changed.changes) throw new Error('MCP_ACTION_NOT_PENDING')
    db.prepare('UPDATE runs SET status=?,ended_at=?,result=? WHERE id=?').run(state,new Date().toISOString(),'mcp_'+status,row.runId)
    db.prepare('UPDATE steps SET status=?,checkpoint=? WHERE id=?').run(state,'mcp_'+status,row.stepId)
    db.prepare('UPDATE tasks SET status=?,version=version+1 WHERE id=?').run(state,row.taskId)
    appendTaskEvent(db,row.taskId,'mcp.'+status,row.actionId)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function rejectMcpAction(db: DatabaseSync, workspace: string, actionId: string, actor: string) {
  finishMcpAction(db,reviewMcpAction(db,workspace,actionId,actor),'rejected')
}

export async function approveMcpAction(db: DatabaseSync, catalog: ToolCatalog, workspace: string, actionId: string, actor: string, currentPermissions: () => ReadonlySet<string>, timeoutMs = 30_000): Promise<unknown> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('INVALID_MCP_TIMEOUT')
  const row = reviewMcpAction(db,workspace,actionId,actor)
  if (row.status !== 'pending') throw new Error('MCP_ACTION_NOT_PENDING')
  const input = row.input
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('INVALID_MCP_ACTION')
  const args: Record<string, unknown> = Object.fromEntries(Object.entries(input))
  const toolId = row.toolId
  const tool = catalog.assertExecutable(toolId, args, currentPermissions, 'mcp')
  if (tool.permission !== 'write' || JSON.stringify(tool.parameters) !== row.schema) throw new Error('MCP_SCHEMA_CHANGED')
  const claimed=db.prepare(`UPDATE mcp_actions SET status='intent' WHERE id=? AND status='pending'
    AND EXISTS (SELECT 1 FROM runs WHERE id=? AND status='waiting' AND result='mcp_approval')
    AND EXISTS (SELECT 1 FROM tasks WHERE id=? AND status='waiting')`).run(actionId,row.runId,row.taskId)
  if (!claimed.changes) throw new Error('MCP_ACTION_NOT_PENDING')
  try {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('MCP_TIMEOUT')) }, timeoutMs) })
    let result: unknown
    try {
      const call = approvedWrites.get(tool)
      result = await Promise.race([call ? call(args) : catalog.execute(toolId, args, currentPermissions, 'mcp'), timeout])
    }
    finally { if (timer) clearTimeout(timer) }
    finishMcpAction(db,row,'completed',result)
    return result
  } catch (error) {
    db.prepare("UPDATE mcp_actions SET status = 'verify' WHERE id = ?").run(actionId)
    throw error
  }
}
