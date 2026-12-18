import type { TaskEvent } from '../../shared/task-types'

export function taskTitle(goal: string) {
  return goal.startsWith('fixture:write:') ? '更新文件 · ' + goal.split(':',3)[2] : goal
}

export function eventTitle({kind,text}: TaskEvent) {
  if (kind === 'task.created' && text.startsWith('任务已创建：')) {
    return '任务已创建：' + taskTitle(text.slice('任务已创建：'.length))
  }
  if (kind === 'run.failed') {
    if (text.endsWith('MODEL_OUTPUT_LIMIT')) return '模型输出超出上限，请拆分目标或提高 AMP_TASK_MAX_TOKENS 后重试'
    if (text.endsWith('budget_exhausted')) return '已用完模型调用轮数，请缩小本次任务范围'
    if (text.endsWith('INTERRUPTED_RESULT_UNKNOWN')) return '执行中断，请核实已生成的文件再决定是否重试'
  }
  if (kind === 'run.started') return text.replace(/^Run [\da-f-]+ 已启动：user_start$/, '已开始执行任务')
  if (kind === 'action.pending') return text.replace(/^动作 [\da-f-]+ 等待审批：/, '等待审批：')
  return text
}
