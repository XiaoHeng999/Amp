import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AmpBridge, HostStatus } from '../shared/host-status'
import { parseCreateResult, parseEvents, parseTask } from '../shared/task-types'

function parseStatus(value: unknown): HostStatus {
  if (typeof value !== 'object' || value === null || !('state' in value)) throw new Error('Invalid Host status')
  if (value.state === 'starting') return { state: 'starting' }
  if (value.state === 'failed' && 'message' in value && typeof value.message === 'string') return { state: 'failed', message: value.message }
  if (value.state === 'ready' && 'health' in value) {
    const h = value.health
    if (typeof h === 'object' && h !== null && 'service' in h && h.service === 'amp-host' && 'pid' in h && typeof h.pid === 'number' && 'version' in h && typeof h.version === 'string' && 'piVersion' in h && typeof h.piVersion === 'string' && 'url' in h && typeof h.url === 'string') return { state: 'ready', health: { service: h.service, pid: h.pid, version: h.version, piVersion: h.piVersion, url: h.url } }
  }
  throw new Error('Invalid Host status')
}

const bridge: AmpBridge = {
  getHostStatus: async (): Promise<HostStatus> => {
    const status: unknown = await ipcRenderer.invoke('amp:host-status')
    return parseStatus(status)
  },
  onHostStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: unknown): void => { listener(parseStatus(status)) }
    ipcRenderer.on('amp:host-status', handler)
    return () => { ipcRenderer.removeListener('amp:host-status', handler) }
  },
  createTask: async (goal, requestId) => {
    const result: unknown = await ipcRenderer.invoke('amp:create-task', goal, requestId)
    return parseCreateResult(result)
  },
  getTask: async (taskId) => {
    const result: unknown = await ipcRenderer.invoke('amp:get-task', taskId)
    return result === null ? null : parseTask(result)
  },
  getEvents: async (taskId, afterSeq) => {
    const result: unknown = await ipcRenderer.invoke('amp:get-events', taskId, afterSeq)
    return parseEvents(result)
  },
}
contextBridge.exposeInMainWorld('amp', bridge)
