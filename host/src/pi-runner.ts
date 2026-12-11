import { Agent, type StreamFn } from '@earendil-works/pi-agent-core'
import { createModels } from '@earendil-works/pi-ai'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import type { DatabaseSync } from 'node:sqlite'
import { resolveModelCredential, type ModelConfig } from './config.js'
import { piReadTool, piProposeTool } from './pi-tools.js'
import { buildModelContext } from './tasks/model-context.js'
import { ModelBudget } from './tasks/model-budget.js'
import { failRun } from './tasks/resume-service.js'
import { appendTaskEvent } from './storage/task-events.js'

export async function runPi(db: DatabaseSync, workspace: string, taskId: string, runId: string, approver: string, config: ModelConfig, injectedStream?: StreamFn): Promise<{ status: 'waiting' | 'failed'; actionId?: string; reason?: string }> {
  const models = createModels()
  models.setProvider(config.provider === 'openai' ? openaiProvider() : anthropicProvider())
  const model = models.getModel(config.provider, config.model)
  if (!model) throw new Error('MODEL_NOT_FOUND')
  const credential = resolveModelCredential(config)
  const budget = new ModelBudget(config.maxTurns)
  const agent = new Agent({
    initialState: { model, systemPrompt: 'You are working on an Amp task. Read the relevant workspace sample using read_file, then propose one exact file with propose_file. A proposal requires human approval. Do not claim the file has been written.', tools: [piReadTool(db, workspace, taskId, runId), piProposeTool(db, workspace, runId, approver)] },
    streamFn: (selected, context, options) => {
      if (!budget.claimTurn()) throw new Error('MODEL_BUDGET_EXHAUSTED')
      return injectedStream ? injectedStream(selected, context, options) : models.streamSimple(selected, context, { ...options, apiKey: credential })
    },
    finishTurn: () => budget.stopReason ? { action: 'end' } : undefined,
    toolExecution: 'sequential',
  })
  agent.subscribe(event => {
    if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
      appendTaskEvent(db, taskId, 'model.text.delta', event.assistantMessageEvent.delta)
    }
  })
  await agent.prompt(buildModelContext(db, workspace, runId))
  const action = db.prepare('SELECT id FROM actions WHERE run_id = ? AND status = ? ORDER BY rowid DESC LIMIT 1').get(runId, 'pending')
  if (action) return { status: 'waiting', actionId: String(action.id) }
  const reason = agent.state.errorMessage ? 'MODEL_ERROR' : budget.stopReason ?? 'MODEL_NO_PROPOSAL'
  failRun(db, workspace, runId, reason)
  return { status: 'failed', reason }
}
