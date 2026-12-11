import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectModel } from '../src/tasks/model-routing.js'
import type { ModelConfig } from '../src/config.js'

const textModel: ModelConfig = { provider: 'openai', model: 'text', credentialRef: 'OPENAI_API_KEY', maxTurns: 2, capabilities: { inputs: ['text'], tools: true } }
const imageModel: ModelConfig = { provider: 'anthropic', model: 'image', credentialRef: 'ANTHROPIC_API_KEY', maxTurns: 4, capabilities: { inputs: ['text', 'image'], tools: true } }

await test('07.02 routes image steps to a capable model and explains missing candidates', () => {
  assert.equal(selectModel([textModel, imageModel], { inputs: ['text', 'image'], tools: true, turns: 3 }).model?.model, 'image')
  assert.deepEqual(selectModel([textModel], { inputs: ['text', 'image'], tools: true, turns: 1 }), { model: null, reason: 'MODEL_INPUT_UNSUPPORTED' })
  assert.deepEqual(selectModel([textModel], { inputs: ['text'], tools: true, turns: 3 }), { model: null, reason: 'MODEL_BUDGET_INSUFFICIENT' })
  assert.deepEqual(selectModel([], { inputs: ['text'], tools: false, turns: 1 }), { model: null, reason: 'MODEL_NOT_CONFIGURED' })
})
