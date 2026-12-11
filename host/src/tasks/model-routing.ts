import type { ModelConfig } from '../config.js'

export interface ModelRequirements { inputs: ('text' | 'image')[]; tools: boolean; turns: number }
export type ModelSelection = { model: ModelConfig; reason: null } | { model: null; reason: 'MODEL_NOT_CONFIGURED' | 'MODEL_INPUT_UNSUPPORTED' | 'MODEL_TOOLS_UNSUPPORTED' | 'MODEL_BUDGET_INSUFFICIENT' }

export function selectModel(candidates: ModelConfig[], required: ModelRequirements): ModelSelection {
  if (candidates.length === 0) return { model: null, reason: 'MODEL_NOT_CONFIGURED' }
  const inputs = candidates.filter(candidate => required.inputs.every(input => (candidate.capabilities?.inputs ?? ['text']).includes(input)))
  if (inputs.length === 0) return { model: null, reason: 'MODEL_INPUT_UNSUPPORTED' }
  const tools = inputs.filter(candidate => !required.tools || (candidate.capabilities?.tools ?? true))
  if (tools.length === 0) return { model: null, reason: 'MODEL_TOOLS_UNSUPPORTED' }
  const budget = tools.find(candidate => candidate.maxTurns >= required.turns)
  return budget ? { model: budget, reason: null } : { model: null, reason: 'MODEL_BUDGET_INSUFFICIENT' }
}
