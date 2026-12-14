import { useRef, useState } from 'react'
import type { Session } from './useSession'

type Command = 'task.start' | 'task.cancel' | 'task.reply' | 'action.approve' | 'action.reject'
interface Operation { name: Command; version: number; checking: boolean }

export function useCommands(workspace: string, taskId: string, session: Session) {
  const scope = JSON.stringify([workspace, taskId])
  const active = useRef(scope)
  active.current = scope
  const inflight = useRef(new Map<string, Operation>())
  const [, update] = useState(0)
  const [failure, fail] = useState({ scope: '', message: '' })
  const task = session.selectedTask
  const key = (name: Command) => scope + (name === 'task.start' ? ':start' : ':change')
  function locked(name: Command) {
    const op = inflight.current.get(key(name))
    return op && (!op.checking || !task || task.version <= op.version) ? op : undefined
  }
  const command = async (name: Command, fields: Record<string,string>) => {
    if (!task || active.current !== scope || locked('task.cancel')) return false
    if (name !== 'task.cancel' && locked('task.start')) return false
    if (name !== 'task.cancel' && name !== 'task.start' && !session.verified) return false
    const entry = { name, version: task.version, checking: false }
    inflight.current.set(key(name), entry)
    update(n => n+1)
    fail({scope, message:''})
    try {
      await window.amp.sendCommand(workspace, name, fields)
      entry.checking = true
      return true
    } catch (error) {
      inflight.current.delete(key(name))
      if (active.current === scope) fail({scope, message:'命令结果待核实，请检查当前状态。' + String(error)})
      return false
    } finally {
      if (active.current === scope) session.refresh()
      update(n => n+1)
    }
  }
  const change = locked('task.cancel')
  return { command, busy: Boolean(change || locked('task.start')), changing: Boolean(change),
    cancelling: change?.name === 'task.cancel', failure: failure.scope === scope ? failure.message : '' }
}
