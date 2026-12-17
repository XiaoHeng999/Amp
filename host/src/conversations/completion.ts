import type { AssistantMessage } from '@earendil-works/pi-ai'

export function completionPolicy(answer:Pick<AssistantMessage,'stopReason'|'content'|'errorMessage'>) {
  const text = answer.content.map(block=>block.type==='text' ? block.text : '').join('')
  if (answer.stopReason === 'aborted') return {status:'cancelled',outcome:'CANCELLED',text} as const
  if (answer.stopReason === 'length') return {status:'failed',outcome:'TRUNCATED',text} as const
  if (answer.stopReason !== 'stop' || answer.errorMessage || answer.content.some(p=>p.type==='toolCall')) {
    return {status:'failed',outcome:'MODEL_ERROR',text} as const
  }
  if (!text.trim()) return {status:'failed',outcome:'EMPTY_RESPONSE',text} as const
  return {status:'done',outcome:'answered',text} as const
}
