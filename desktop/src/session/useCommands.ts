import { useRef, useState } from 'react'
import type { Session } from './useSession'

type Command = 'task.submitPatch' | 'task.start' | 'task.cancel' | 'task.reply' | 'action.approve' | 'action.reject'
interface Operation { name: Command; version: number; phase: 'sending' | 'checking' | 'unknown' }
const progress = {
  'task.submitPatch': '正在提交草稿审批',
  'task.start': '正在启动任务', 'task.cancel': '正在取消任务', 'task.reply': '正在提交回复',
  'action.approve': '正在写入已批准的内容', 'action.reject': '正在拒绝提案',
}

export function useCommands(workspace: string, taskId: string, session: Session) {
  const scope = JSON.stringify([workspace, taskId])
  const active = useRef(session.generation)
  active.current = session.generation
  const inflight = useRef(new Map<string, Operation>()).current
  const [, update] = useState(0)
  const render = () => update(n => n+1)
  const [failure, fail] = useState({ scope: '', message: '' })
  const task = session.selectedTask
  const key = (name: Command) => scope + (name === 'task.start' ? ':start' : ':change')
  function locked(name: Command) {
    const op = inflight.get(key(name))
    if (!op) return undefined
    // Host snapshots supersede a late command response, even while its IPC is pending.
    if (task && task.version > op.version && (name !== 'task.start' || task.status !== 'running')) return undefined
    return op
  }
  const reconcile = async (op: Operation) => {
    const id = key(op.name)
    if (inflight.get(id) !== op) return
    op.phase = 'checking'
    render()
    try {
      const latest = await window.amp.getTask(workspace,taskId)
      if (!latest || latest.id !== taskId || latest.workspace !== workspace || latest.version < op.version) throw new Error()
      if (inflight.get(id) !== op) return
      if (latest.version === op.version) {
        inflight.delete(id)
        if (active.current === session.generation) fail({scope,message:'任务状态未变，请检查后再操作。'})
      }
      if (active.current === session.generation) session.refresh()
    } catch { op.phase = 'unknown' }
    finally { render() }
  }
  const command = async (name: Command, fields: Record<string,string>) => {
    if (!task || active.current !== session.generation || locked('task.cancel')) return false
    if (name !== 'task.cancel' && locked('task.start')) return false
    if (name !== 'task.cancel' && name !== 'task.start' && !session.verified) return false
    const entry: Operation = { name, version: task.version, phase: 'sending' }
    inflight.set(key(name), entry)
    render()
    fail({scope, message:''})
    try {
      await window.amp.sendCommand(workspace, name, fields)
      entry.phase = 'checking'
      if (active.current === session.generation) session.refresh()
      return true
    } catch {
      await reconcile(entry)
      return false
    } finally { render() }
  }
  const change = locked('task.cancel')
  const current = change ?? locked('task.start')
  return { command, busy: Boolean(current), changing: Boolean(change),
    progress: current && current.phase !== 'unknown' && !(current.name === 'task.start' && task?.status === 'running')
      ? current.phase === 'checking' ? '正在核实操作结果' : progress[current.name] : '',
    verify: current?.phase === 'unknown' ? () => { reconcile(current).catch(console.error) } : null,
    cancelling: change?.name === 'task.cancel', failure: failure.scope === scope ? failure.message : '' }
}
