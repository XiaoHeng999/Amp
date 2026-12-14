import type { TaskEvent } from '../../shared/task-types'

export function taskTitle(goal: string) {
  return goal.startsWith('fixture:write:') ? '更新文件 · ' + goal.split(':',3)[2] : goal
}

export function eventTitle({kind,text}: TaskEvent) {
  if (kind === 'task.created' && text.startsWith('任务已创建：')) {
    return '任务已创建：' + taskTitle(text.slice('任务已创建：'.length))
  }
  if (kind === 'run.started') return text.replace(/^Run [\da-f-]+ 已启动：user_start$/, '已开始执行任务')
  if (kind === 'action.pending') return text.replace(/^动作 [\da-f-]+ 等待审批：/, '等待审批：')
  return text
}
