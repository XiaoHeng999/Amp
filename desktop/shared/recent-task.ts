export interface KeyValueStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
const key = 'amp.recentTaskId'
const taskIdPattern = /^[0-9a-f-]{36}$/

export function readRecentTaskId(storage: KeyValueStorage): string | null {
  const value = storage.getItem(key)
  return value && taskIdPattern.test(value) ? value : null
}

export function saveRecentTaskId(storage: KeyValueStorage, taskId: string): void {
  if (!taskIdPattern.test(taskId)) throw new Error('Invalid task ID')
  storage.setItem(key, taskId)
}
