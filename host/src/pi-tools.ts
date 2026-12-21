import type { proposalCheck } from './tasks/proposal-check.js'
import { workScope } from './conversations/plans.js'
import { projectPath } from './conversations/project.js'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { DatabaseSync } from 'node:sqlite'
import { ToolDispatcher } from './tools/dispatcher.js'
import { registerReadFile } from './tools/read-file.js'
import { proposeAction } from './tools/actions.js'

function argument(params: unknown, key: string): string {
  if (typeof params !== 'object' || params === null) throw new Error('INVALID_TOOL_ARGUMENT')
  const value: unknown = (params as Record<string, unknown>)[key]
  if (typeof value !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
  return value
}

export function piProposeTool(db: DatabaseSync, workspace: string, runId: string, approver: string, gate?:ReturnType<typeof proposalCheck>): AgentTool {
  return {
    name: 'propose_file', label: 'Propose file', description: 'Propose exact UTF-8 content for approval. This does not write the file.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
    async execute(_id, params, signal) {
      const path = argument(params, 'path')
      const task=db.prepare('SELECT task_id FROM runs r JOIN steps s ON r.step_id=s.id WHERE r.id=?').get(runId)
      const scope=task && workScope(db,String(task.task_id))
      if (scope) {
        if (scope.target!==path) throw new Error('OUTSIDE_PLAN')
        projectPath(workspace,path)
      }
      const content = argument(params, 'content')
      if (gate) await gate.validate(path, content, signal)
      const action = proposeAction(db, workspace, runId, path, Buffer.from(content, 'utf8'), approver, new Date(Date.now() + 3600000).toISOString())
      return Promise.resolve({ content: [{ type: 'text' as const, text: `actionId: ${action.id}; awaiting approval` }], details: { actionId: action.id }, terminate: true })
    },
    replay: 'never', executionMode: 'sequential',
  }
}

export function piReadTool(db: DatabaseSync, workspace: string, taskId: string, runId: string,
  gate?: ReturnType<typeof proposalCheck>, currentPermissions: () => ReadonlySet<string> = () => new Set(['workspace.read'])): AgentTool {
  const dispatcher = new ToolDispatcher({ db, workspace, taskId, runId, currentPermissions })
  return adaptReadTool(dispatcher, gate)
}

export function adaptReadTool(dispatcher: ToolDispatcher, gate?: ReturnType<typeof proposalCheck>): AgentTool {
  const read = registerReadFile(dispatcher, gate)
  return {
    name: 'read_file', label: 'Read workspace file', description: read.description, parameters: read.parameters,
    execute(callId, params, signal) {
      return read.dispatch(callId, params, signal).then(({ content, details }) => ({
        content: [{ type: 'text' as const, text: content }], details,
      }))
    },
  }
}

import { answeredQuestion } from './tasks/answered-question.js'
import { waitForQuestion } from './tasks/resume-service.js'
export function piQuestionTool(db:DatabaseSync,workspace:string,runId:string):AgentTool {
  return {
    name:'ask_user',label:'Ask user',description:'Pause when an essential detail is missing. Ask one precise question.',
    parameters:{type:'object',properties:{question:{type:'string'}},required:['question'],additionalProperties:false},
    execute(_id,params) {
      const question=argument(params,'question').trim()
      if (!question || question.length>1000) throw new Error('INVALID_QUESTION')
      const prior=answeredQuestion(db,workspace,runId,question)
      if (prior) return Promise.resolve({
        content:[{type:'text' as const,text:'Already answered. Continue within existing permissions. '+JSON.stringify(prior.answer)}],
        details:{questionId:prior.questionId,reused:true}
      })
      const details=waitForQuestion(db,workspace,runId,question)
      return Promise.resolve({content:[{type:'text' as const,text:'Paused for clarification'}],details,terminate:true})
    },
    replay:'never',executionMode:'sequential'
  }
}
