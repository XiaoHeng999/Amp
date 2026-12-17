import { modes, type Mode } from '../../shared/workspace-view'

const fallback = new Map<string, string>()
export const storage = {
  temporary(key:string) {return fallback.has(key)},
  getItem(key: string) {
    if (fallback.has(key)) return fallback.get(key) || null
    try { return localStorage.getItem(key) } catch { return null }
  },
  setItem(key: string, value: string) {
    try {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
      fallback.delete(key)
    } catch { fallback.set(key, value) }
  },
}
const key = 'amp.layout.v1'
function entries(): [string,string][] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? '[]')
    if (Array.isArray(parsed)) return parsed.filter((item: unknown): item is [string,string] =>
      Array.isArray(item) && item.length === 2 && item.every(v => typeof v === 'string')).slice(-128)
  } catch { return [] }
  return []
}
const settings = new Map(entries())
let pending: number | undefined
function flush() {
  if (pending === undefined) return
  window.clearTimeout(pending)
  pending = undefined
  storage.setItem(key, JSON.stringify([...settings]))
}
window.addEventListener('pagehide', flush)

export function preference(id: string, value?: string) {
  if (value !== undefined) {
    settings.delete(id)
    settings.set(id, value)
    const oldest = settings.keys().next()
    if (settings.size > 128 && !oldest.done) settings.delete(oldest.value)
    window.clearTimeout(pending)
    pending = window.setTimeout(flush, 80)
  }
  return settings.get(id)
}
export function preferredMode(workspace: string, taskId: string): Mode {
  const stored = preference(JSON.stringify([workspace,taskId]))
  return modes.find(mode => mode === stored) ?? modes.find(mode => mode === preference(JSON.stringify([workspace,'']))) ?? 'assistant'
}
