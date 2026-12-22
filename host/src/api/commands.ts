import { approveMcpAction, rejectMcpAction, reviewMcpAction } from '../adapters/mcp.js'
import { mcpAccess } from '../adapters/mcp-access.js'
import {assertBranchCommand} from '../conversations/branches.js'
import {startDependents} from '../conversations/schedule.js'
import { modelQuestion,resumeModel } from '../tasks/answer-model.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { createTask, getTask, TaskConflictError } from '../tasks/task-service.js'
import { cancelTask, finishRun, replyToQuestion } from '../tasks/resume-service.js'
import { approveAction, rejectAction, submitPatch } from '../tools/actions.js'
import { armWriteFault, consumeWriteFault } from '../tools/faults.js'
import type { ModelConfig } from '../config.js'
import { send, taskHeader, actionPayload, workspaceAllowed } from './http.js'
import { executeStart } from '../tasks/execute-start.js'

async function readJson(request: IncomingMessage): Promise<unknown> {
  request.setEncoding('utf8')
  let body = ''
  for await (const chunk of request) {
    body += String(chunk)
    if (body.length > 16384) throw new Error('Request too large')
  }
  return JSON.parse(body) as unknown
}

export async function handleCommand(db: DatabaseSync, request: IncomingMessage, response: ServerResponse,
  workspace: string, workspaceRoot: string | undefined, modelConfig: ModelConfig | undefined, modelCandidates: ModelConfig[]): Promise<boolean> {
  if (request.method !== 'POST') { send(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return true }
  let input: unknown
  try { input = await readJson(request) } catch { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
  if (typeof input !== 'object' || input === null || !('version' in input) || input.version !== 1) { send(response, 400, { code: 'UNSUPPORTED_VERSION' }); return true }
  if (!('command' in input) || !('requestId' in input) || typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 200) { send(response, 400, { code: 'INVALID_REQUEST' }); return true }
  try {
    if(input.command==='task.submitPatch') {
      if(!workspaceAllowed(workspace,workspaceRoot)) throw new Error('WORKSPACE_NOT_ALLOWED')
      const approver=taskHeader(request,'x-amp-user')
      if(!approver || !('taskId' in input) || typeof input.taskId!=='string' || !('branchId' in input) ||
        !('candidateId' in input) || typeof input.candidateId!=='string' || !('draftVersion' in input) ||
        typeof input.draftVersion!=='string' || !/^[1-9]\d{0,14}$/.test(input.draftVersion)) {
        send(response,400,{code:'INVALID_REQUEST'})
        return true
      }
      assertBranchCommand(db,workspace,{taskId:input.taskId,branchId:input.branchId})
      const action=submitPatch(db,workspace,{approver,taskId:input.taskId,candidateId:input.candidateId,version:Number(input.draftVersion)})
      send(response,200,actionPayload(action))
      return true
    }
    if ('branchId' in input) assertBranchCommand(db,workspace,input)
    if (input.command === 'task.create' && 'goal' in input && typeof input.goal === 'string' && input.goal.trim() && input.goal.length <= 10000) {
      send(response, 200, createTask(db, workspace, input.requestId, input.goal))
    } else if (input.command === 'task.start' && 'taskId' in input && typeof input.taskId === 'string') {
      const task = getTask(db, workspace, input.taskId)
      if (!task) { send(response, 404, { code: 'NOT_FOUND' }); return true }
      const result = await executeStart(db, workspace, task, input, taskHeader(request, 'x-amp-user'),
        workspaceAllowed(workspace, workspaceRoot), modelConfig, modelCandidates)
      send(response, 200, result)
    } else if (input.command === 'task.reply' && 'questionId' in input && typeof input.questionId === 'string' && 'answer' in input && typeof input.answer === 'string' && input.answer.length <= 10000) {
      const resume=modelQuestion(db,workspace,input.questionId)
      const actor=taskHeader(request,'x-amp-user')
      if (resume && (!actor || !modelConfig || !workspaceAllowed(workspace,workspaceRoot))) throw new Error('WORKSPACE_NOT_ALLOWED')
      const run = replyToQuestion(db, workspace, input.requestId, input.questionId, input.answer)
      if (resume && actor && modelConfig) {
        send(response,200,run)
        await resumeModel(db,workspace,input.requestId,modelConfig,actor)
        return true
      }
      if (db.prepare('SELECT status FROM runs WHERE id = ?').get(run.runId)?.status === 'running') finishRun(db, workspace, run.runId)
      send(response, 200, run)
    } else if (input.command === 'task.cancel' && 'taskId' in input && typeof input.taskId === 'string') {
      send(response, 200, cancelTask(db, workspace, input.taskId))
    } else if ((input.command === 'mcp.review' || input.command === 'mcp.approve' || input.command === 'mcp.reject')
      && 'actionId' in input && typeof input.actionId === 'string') {
      if (!workspaceAllowed(workspace,workspaceRoot)) throw new Error('WORKSPACE_NOT_ALLOWED')
      const actor=taskHeader(request,'x-amp-user')
      if (!actor) { send(response,400,{code:'INVALID_ACTOR'}); return true }
      const row=reviewMcpAction(db,workspace,input.actionId,actor)
      if (input.command==='mcp.reject') rejectMcpAction(db,workspace,row.actionId,actor)
      if (input.command==='mcp.approve') {
        const access=mcpAccess(db,workspace,row.taskId)
        if (!access) throw new Error('TOOL_FORBIDDEN')
        try {
          await approveMcpAction(db,access.catalog,workspace,row.actionId,actor,()=>access.permissions(row.toolId))
        } catch (error) {
          if (reviewMcpAction(db,workspace,row.actionId,actor).status==='verify') throw new Error('WRITE_REQUIRES_VERIFICATION')
          throw error
        }
      }
      const {actionId,taskId,toolId,input:args,status}=reviewMcpAction(db,workspace,row.actionId,actor)
      send(response,200,{actionId,taskId,toolId,input:args,status})
    } else if ((input.command === 'action.approve' || input.command === 'action.reject') && 'actionId' in input && typeof input.actionId === 'string') {
      if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
      const actor = taskHeader(request, 'x-amp-user')
      if (!actor) { send(response, 400, { code: 'INVALID_ACTOR' }); return true }
      const actionId = input.actionId
      const action = input.command === 'action.approve'
        ? approveAction(db, workspace, actionId, actor, () => { if (consumeWriteFault(db, actionId)) process.exit(87) })
        : rejectAction(db, workspace, actionId, actor)
      send(response, 200, actionPayload(action))
      if(modelConfig && action.status==='completed') await startDependents(db,workspace,action.taskId,actor,modelConfig,modelCandidates)
    } else if (input.command === 'action.armFault' && 'actionId' in input && typeof input.actionId === 'string') {
      if (!workspaceAllowed(workspace, workspaceRoot)) { send(response, 403, { code: 'WORKSPACE_NOT_ALLOWED' }); return true }
      armWriteFault(db, workspace, input.actionId)
      send(response, 200, { armed: true })
    } else send(response, 400, { code: 'INVALID_REQUEST' })
  } catch (error) {
    if (!(error instanceof Error)) throw error
    const code = error instanceof TaskConflictError ? error.code : error.message
    if (['PATCH_CHECK_REQUIRED','STALE_CANDIDATE','INVALID_PATCH_SNAPSHOT','MCP_ACTION_NOT_PENDING','MCP_SCHEMA_CHANGED','INVALID_TOOL_ARGUMENT','TOOL_NOT_FOUND','REQUEST_CONFLICT', 'QUESTION_NOT_OPEN', 'TASK_NOT_READY', 'TASK_NOT_ACTIVE',
      'WRITE_REQUIRES_VERIFICATION', 'ACTION_NOT_READY', 'HEAD_CHANGED', 'ACTION_NOT_PENDING', 'FORBIDDEN_APPROVER', 'TARGET_BUSY', 'ACTION_CONFLICT'].includes(code)) {
      send(response, 409, { code })
    } else if (code === 'INVALID_TASK_PACKAGES') {
      send(response, 400, { code })
    } else if (code === 'MCP_ACTION_NOT_FOUND' || code === 'ACTION_NOT_FOUND' || code === 'TASK_NOT_FOUND') {
      send(response, 404, { code })
    } else if (code === 'TOOL_FORBIDDEN' || code === 'TEST_FAULTS_DISABLED' || code === 'WORKSPACE_NOT_ALLOWED') {
      send(response, 403, { code })
    } else throw error
  }
  return true
}
