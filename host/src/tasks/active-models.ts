import type { DatabaseSync } from 'node:sqlite'

// The database is authoritative; this registry interrupts in-flight model I/O.
const active = new WeakMap<DatabaseSync, Map<string, Set<() => void>>>()

export function registerActiveModel(db: DatabaseSync, taskId: string, cancel: () => void): () => void {
  let tasks = active.get(db)
  if (!tasks) { tasks = new Map(); active.set(db, tasks) }
  let callbacks = tasks.get(taskId)
  if (!callbacks) { callbacks = new Set(); tasks.set(taskId, callbacks) }
  callbacks.add(cancel)
  return () => {
    callbacks.delete(cancel)
    if (callbacks.size === 0) tasks.delete(taskId)
  }
}

export function abortActiveModels(db: DatabaseSync, taskId: string): void {
  for (const cancel of active.get(db)?.get(taskId) ?? []) {
    // Cancellation has already committed and must not be undone by a listener.
    try { cancel() } catch { /* Persisted state still prevents further work. */ }
  }
}
