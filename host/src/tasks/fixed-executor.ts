export function fixedQuestion(goal: string): string {
  if (goal === 'fixture:fail') throw new Error('FIXED_EXECUTOR_FAILURE')
  return `任务“${goal}”：请回复以“交付内容：”开头的报告正文。`
}

export function acceptsOutput(answer: string): boolean {
  return answer.startsWith('交付内容：') && answer.slice('交付内容：'.length).trim().length > 0
}
