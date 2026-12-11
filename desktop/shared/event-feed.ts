import type { TaskEvent } from './task-types'

export function mergeEvents(current: TaskEvent[], incoming: TaskEvent[]): TaskEvent[] {
  const events = new Map(current.map(event => [event.seq, event]))
  for (const event of incoming) events.set(event.seq, event)
  return [...events.values()].sort((a, b) => a.seq - b.seq)
}
