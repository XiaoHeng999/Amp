import {registerPcb,type PcbName} from './tools/pcb.js'
import { registerSubmit } from './tools/patch-submit.js'
import { registerPatchCheck } from './tools/patch-check-tool.js'
import { reportTool } from './tools/selection.js'
import { codingTools } from './domains/coding/coding-tools.js'
import type { proposalCheck } from './tasks/proposal-check.js'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { DatabaseSync } from 'node:sqlite'
import { defaultRunPermissions, dispatcherForRun, ToolDispatcher } from './tools/dispatcher.js'
import { registerTextSearch } from './tools/text-search.js'
import { registerDirectory } from './tools/directory.js'
import { registerReadFile } from './tools/read-file.js'
import { registerPreview } from './tools/preview-tool.js'
import { registerPatch } from './tools/patch-tool.js'
import { registerProposal } from './tools/propose-file.js'
import { registerQuestion } from './tools/ask-user.js'

function waitingTool(name: string, label: string, tool: ReturnType<typeof registerSubmit> | ReturnType<typeof registerPatchCheck> | ReturnType<typeof registerPatch> | ReturnType<typeof registerProposal> | ReturnType<typeof registerQuestion>): AgentTool {
  return {
    name, label, description: tool.description, parameters: tool.parameters,
    async execute(callId, params, signal) {
      const { content, details, terminate } = await tool.dispatch(callId, params, signal)
      return { content: [{ type: 'text' as const, text: content }], details, ...(terminate ? { terminate } : {}) }
    },
    replay: 'never', executionMode: 'sequential',
  }
}

export function adaptPreviewTool(dispatcher:ToolDispatcher) {
  return readTool('preview_diff','Preview draft changes',registerPreview(dispatcher))
}

export function adaptSubmitTool(dispatcher:ToolDispatcher,approver:string) {
  return waitingTool('submit_changes','Submit for approval',registerSubmit(dispatcher,approver))
}

export function adaptCheckTool(dispatcher:ToolDispatcher) {
  return waitingTool('run_check','Check draft',registerPatchCheck(dispatcher))
}

export function adaptPatchTool(dispatcher: ToolDispatcher): AgentTool {
  return waitingTool('propose_patch','Draft patch',registerPatch(dispatcher))
}

export function piProposeTool(db: DatabaseSync, workspace: string, runId: string, approver: string, gate?:ReturnType<typeof proposalCheck>): AgentTool {
  return adaptProposalTool(dispatcherForRun(db, workspace, runId), approver, gate)
}

export function adaptProposalTool(dispatcher: ToolDispatcher, approver: string, gate?: ReturnType<typeof proposalCheck>): AgentTool {
  return waitingTool('propose_file', 'Propose file', registerProposal(dispatcher, approver, gate))
}

export function piReadTool(db: DatabaseSync, workspace: string, taskId: string, runId: string,
  gate?: ReturnType<typeof proposalCheck>, currentPermissions: () => ReadonlySet<string> = defaultRunPermissions): AgentTool {
  const dispatcher = new ToolDispatcher({ db, workspace, taskId, runId, currentPermissions })
  return adaptReadTool(dispatcher, gate)
}

export function adaptReadTool(dispatcher: ToolDispatcher, gate?: ReturnType<typeof proposalCheck>): AgentTool {
  return readTool('read_file', 'Read workspace file', registerReadFile(dispatcher, gate))
}

export function adaptDirectoryTool(dispatcher: ToolDispatcher, name: 'list_directory' | 'search_files' = 'list_directory'): AgentTool {
  return readTool(name, name === 'search_files' ? 'Search filenames' : 'List directory', registerDirectory(dispatcher, name))
}

export function adaptReportTool(dispatcher: ToolDispatcher) {
  const {db,workspace,taskId,runId,currentPermissions} = dispatcher.context
  const coding = codingTools(db,workspace,taskId,currentPermissions)
  const tool = dispatcher.register({
    ...reportTool,
    parameters: {type:'object',properties:{},required:[],additionalProperties:false},
    async execute(input,signal) {
      const report = await coding.read(input)
      dispatcher.assertActive(signal)
      return {content:JSON.stringify(report),details:{runId}}
    },
  })
  const adapter: AgentTool = {
    name:reportTool.name,label:'Latest task test report',description:tool.description,parameters:tool.parameters,
    async execute(callId,params,signal) {
      const {content,details}=await tool.dispatch(callId,params,signal)
      return {content:[{type:'text',text:content}],details}
    },
  }
  return {adapter,visible:coding.visible}
}

export function adaptTextSearchTool(dispatcher: ToolDispatcher): AgentTool {
  return readTool('search_text', 'Search file contents', registerTextSearch(dispatcher))
}

function readTool(name: string, label: string, read: ReturnType<typeof registerReadFile>): AgentTool {
  return {
    name, label, description: read.description, parameters: read.parameters,
    execute(callId, params, signal) {
      return read.dispatch(callId, params, signal).then(({ content, details }) => ({
        content: [{ type: 'text' as const, text: content }], details,
      }))
    },
  }
}

export function piQuestionTool(db: DatabaseSync, workspace: string, runId: string): AgentTool {
  return adaptQuestionTool(dispatcherForRun(db, workspace, runId))
}

export function adaptQuestionTool(dispatcher: ToolDispatcher): AgentTool {
  return waitingTool('ask_user', 'Ask user', registerQuestion(dispatcher))
}

export function adaptPcbTool(dispatcher: ToolDispatcher, name: PcbName): AgentTool {
  return readTool(name, name, registerPcb(dispatcher,name))
}
