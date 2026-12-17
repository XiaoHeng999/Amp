import { createModels } from '@earendil-works/pi-ai'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import type { ModelConfig } from './config.js'

export function configuredModels(config: ModelConfig, fallback?: ModelConfig) {
  const models = createModels()
  const provider = (name: ModelConfig['provider']) => name === 'openai' ? openaiProvider() : name === 'anthropic' ? anthropicProvider() : deepseekProvider()
  models.setProvider(provider(config.provider))
  if (fallback && fallback.provider !== config.provider) models.setProvider(provider(fallback.provider))
  return models
}
