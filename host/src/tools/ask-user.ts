import { nativeTools } from './selection.js'
import { answeredQuestion } from '../tasks/answered-question.js'
import { waitForQuestion } from '../tasks/resume-service.js'
import type { ToolDispatcher } from './dispatcher.js'

type QuestionResult =
  | { content: string; details: ReturnType<typeof waitForQuestion>; terminate: true }
  | { content: string; details: { questionId: string; reused: true }; terminate: false }

export function registerQuestion(dispatcher: ToolDispatcher) {
  const { db, workspace, runId } = dispatcher.context
  return dispatcher.register<QuestionResult>({
    ...nativeTools.ask_user, environment: 'local',
    description: 'Pause when an essential detail is missing. Ask one precise question.',
    parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false },
    execute(input) {
      if (typeof input.question !== 'string') throw new Error('INVALID_TOOL_ARGUMENT')
      const question = input.question.trim()
      if (!question || question.length > 1000) throw new Error('INVALID_QUESTION')
      const prior = answeredQuestion(db, workspace, runId, question)
      if (prior) return Promise.resolve<QuestionResult>({
        content: 'Already answered. Continue within existing permissions. ' + JSON.stringify(prior.answer),
        details: { questionId: prior.questionId, reused: true }, terminate: false,
      })
      const details = waitForQuestion(db, workspace, runId, question)
      return Promise.resolve<QuestionResult>({ content: 'Paused for clarification', details, terminate: true })
    },
  })
}
