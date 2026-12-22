import { defaultRunPermissions } from '../tools/dispatcher.js'
import { codingTools } from '../domains/coding/coding-tools.js'
import type { ProposalPolicy } from './proposal-check.js'
import { workScope } from '../conversations/plans.js'
import { projectPath } from '../conversations/project.js'
import type { TaskSnapshot } from './task-service.js'
import type { DatabaseSync } from 'node:sqlite'
import { fixedQuestion } from './fixed-executor.js'
import { failRun, startRun, waitForQuestion } from './resume-service.js'
import { proposeAction } from '../tools/actions.js'
import { runPi } from '../pi-runner.js'
import type { ModelConfig } from '../config.js'
import { selectModel } from './model-routing.js'

function selectForStart(input: object, modelConfig: ModelConfig | undefined, modelCandidates: ModelConfig[]) {
  const requiredInputs = 'requiredInputs' in input ? input.requiredInputs : ['text']
  const requiredTurns = 'requiredTurns' in input ? input.requiredTurns : 1
  if (!Array.isArray(requiredInputs) || requiredInputs.length === 0 || requiredInputs.some(value => value !== 'text' && value !== 'image') || typeof requiredTurns !== 'number' || !Number.isSafeInteger(requiredTurns) || requiredTurns < 1) throw new Error('INVALID_MODEL_REQUIREMENTS')
  const requirements = { inputs: requiredInputs as ('text' | 'image')[], tools: true, turns: requiredTurns }
  const selection = selectModel([...(modelConfig ? [modelConfig] : []), ...modelCandidates], requirements)
  if (!selection.model) throw new Error(selection.reason)
  const fallback = [modelConfig, ...modelCandidates].find(candidate => candidate && candidate !== selection.model && selectModel([candidate], requirements).model)
  return {selection,fallback}
}

export async function executeStart(db: DatabaseSync, workspace: string, task: TaskSnapshot, input: object,
  actor: string | null, allowed: boolean, modelConfig: ModelConfig | undefined, modelCandidates: ModelConfig[], policy?: ProposalPolicy): Promise<object> {
  const scope=workScope(db,task.id)
  const revision='reviseCandidateId' in input ? input.reviseCandidateId : undefined
  if (revision!==undefined && (!scope?.patchDraft || typeof revision!=='string' || !revision)) throw new Error('TASK_NOT_READY')
  if (scope?.patchDraft && (policy || !actor)) throw new Error('TASK_NOT_READY')
  if (scope) {
    if (!allowed || !modelConfig || scope.blocked || task.status!==(revision?'waiting':'ready')) throw new Error('TASK_NOT_READY')
    projectPath(workspace,scope.target)
  }
  const fixture = /^fixture:write:([^:]+):([A-Za-z0-9+/]*={0,2})$/.exec(task.goal)
  const coding = 'packages' in input
  if (coding) {
    if (!allowed) throw new Error('WORKSPACE_NOT_ALLOWED')
    if (!actor || !Array.isArray(input.packages) || input.packages.length !== 1 || input.packages[0] !== 'coding' ||
        fixture || policy || (!modelConfig && !modelCandidates.length)) throw new Error('INVALID_TASK_PACKAGES')
  }
  // Invalid review requests must not consume the last failed-test checkpoint.
  let prepared
  if (coding) {
    try { prepared = selectForStart(input,modelConfig,modelCandidates) }
    catch { throw new Error('INVALID_TASK_PACKAGES') }
  }
  const run = startRun(db, workspace, task.id, coding ? 'coding_report' : 'user_start',revision)
  try {
    if (policy && (fixture || (!modelConfig && !modelCandidates.length))) throw new Error('CHECK_REQUIRES_MODEL')
    if (fixture) {
      if (!allowed) throw new Error('WORKSPACE_NOT_ALLOWED')
      const target = fixture[1]
      const encoded = fixture[2]
      if (!target || encoded === undefined || !actor || Buffer.from(encoded, 'base64').toString('base64') !== encoded) throw new Error('INVALID_FIXTURE')
      const action = proposeAction(db, workspace, run.runId, target, Buffer.from(encoded, 'base64'), actor, new Date(Date.now() + 3600000).toISOString())
      return { ...run, actionId: action.id, status: 'waiting' }
    }
    if (modelConfig || modelCandidates.length > 0 || 'requiredInputs' in input) {
      if (!allowed) throw new Error('WORKSPACE_NOT_ALLOWED')
      if (!actor) throw new Error('INVALID_ACTOR')
      const {selection,fallback} = prepared ?? selectForStart(input,modelConfig,modelCandidates)
      if (coding) codingTools(db,workspace,task.id,defaultRunPermissions).enable()
      return { ...run, ...await runPi(db, workspace, run.taskId, run.runId, actor, selection.model, undefined, fallback, policy) }
    }
    const waiting = waitForQuestion(db, workspace, run.runId, fixedQuestion(task.goal))
    return { ...run, questionId: waiting.questionId }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'UNKNOWN_EXECUTOR_FAILURE'
    failRun(db, workspace, run.runId, reason)
    return { ...run, status: 'failed', reason }
  }
}
