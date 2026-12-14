import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AmpBridge, HostStatus } from '../shared/host-status'
import type { CreateResult, TaskEvent, TaskSnapshot } from '../shared/task-types'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseCreateResult(value: unknown): CreateResult {
  if (!record(value) || typeof value.taskId !== 'string' || !value.taskId || value.version !== 1) throw new Error('Invalid create response')
  return { taskId: value.taskId, version: 1 }
}

function parseTask(value: unknown): TaskSnapshot {
  if (!record(value) || typeof value.id !== 'string' || typeof value.workspace !== 'string' || typeof value.goal !== 'string' || typeof value.version !== 'number' || typeof value.status !== 'string') throw new Error('Invalid task response')
  return { id: value.id, workspace: value.workspace, goal: value.goal, version: value.version, status: value.status }
}

function parseEvents(value: unknown): TaskEvent[] {
  if (!Array.isArray(value)) throw new Error('Invalid event response')
  return value.map((item: unknown) => {
    if (!record(item) || typeof item.taskId !== 'string' || typeof item.seq !== 'number' || !Number.isSafeInteger(item.seq) || typeof item.kind !== 'string' || typeof item.text !== 'string') throw new Error('Invalid event response')
    return { taskId: item.taskId, seq: item.seq, kind: item.kind, text: item.text }
  })
}

function parseStatus(value: unknown): HostStatus {
  if (typeof value !== 'object' || value === null || !('state' in value)) throw new Error('Invalid Host status')
  if (value.state === 'starting') return { state: 'starting' }
  if (value.state === 'failed' && 'message' in value && typeof value.message === 'string') return { state: 'failed', message: value.message }
  if (value.state === 'ready' && 'health' in value) {
    const workspace = 'workspace' in value && typeof value.workspace === 'string' ? value.workspace : ''
    const h = value.health
    if (typeof h === 'object' && h !== null && 'service' in h && h.service === 'amp-host' && 'pid' in h && typeof h.pid === 'number' && 'version' in h && typeof h.version === 'string' && 'piVersion' in h && typeof h.piVersion === 'string' && 'url' in h && typeof h.url === 'string') return { state: 'ready', workspace, health: { service: h.service, pid: h.pid, version: h.version, piVersion: h.piVersion, url: h.url } }
  }
  throw new Error('Invalid Host status')
}

const bridge: AmpBridge = {
  getPending: (workspace, taskId) => ipcRenderer.invoke("amp:get-pending", workspace, taskId) as ReturnType<AmpBridge["getPending"]>,
  chooseWorkspace: async () => {
    const result: unknown = await ipcRenderer.invoke('amp:choose-workspace')
    if (result !== null && (typeof result !== 'string' || !result)) throw new Error('Invalid workspace')
    return result
  },
  getHostStatus: async (): Promise<HostStatus> => {
    const status: unknown = await ipcRenderer.invoke('amp:host-status')
    return parseStatus(status)
  },
  onHostStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: unknown): void => { listener(parseStatus(status)) }
    ipcRenderer.on('amp:host-status', handler)
    return () => { ipcRenderer.removeListener('amp:host-status', handler) }
  },
  createTask: async (workspace, goal, requestId) => {
    const result: unknown = await ipcRenderer.invoke('amp:create-task', workspace, goal, requestId)
    return parseCreateResult(result)
  },
  getTask: async (workspace, taskId) => {
    const result: unknown = await ipcRenderer.invoke('amp:get-task', workspace, taskId)
    return result === null ? null : parseTask(result)
  },
  listTasks: async workspace => {
    const result: unknown = await ipcRenderer.invoke('amp:list-tasks', workspace)
    if (!Array.isArray(result)) throw new Error('Invalid task list')
    return result.map(parseTask)
  },
  getEvents: async (workspace, taskId, afterSeq) => {
    const result: unknown = await ipcRenderer.invoke('amp:get-events', workspace, taskId, afterSeq)
    return parseEvents(result)
  },
  getQuestions: async (workspace, taskId) => ipcRenderer.invoke('amp:get-questions', workspace, taskId) as Promise<{ id: string; text: string }[]>,
  getAction: async (workspace, actionId) => ipcRenderer.invoke('amp:get-action', workspace, actionId) as Promise<import('../shared/task-types').ActionView | null>,
  getActionPreview: async (workspace, actionId) => ipcRenderer.invoke('amp:get-action-preview', workspace, actionId) as Promise<string>,
  sendCommand: async (workspace, command, fields) => { await ipcRenderer.invoke('amp:send-command', workspace, command, fields) },
  listArtifacts: async (workspace, taskId) => ipcRenderer.invoke('amp:list-artifacts', workspace, taskId) as Promise<import('../shared/task-types').ArtifactView[]>,
  listPreviews: async (workspace, taskId) => ipcRenderer.invoke('amp:list-previews', workspace, taskId) as Promise<import('../shared/task-types').PreviewJobView[]>,
  getPreviewImage: async (workspace, jobId) => ipcRenderer.invoke('amp:get-preview-image', workspace, jobId) as Promise<string>,
  openPreviewProject: async (workspace, jobId) => { await ipcRenderer.invoke('amp:open-preview-project', workspace, jobId) },
  listTestReports: async (workspace, taskId) => ipcRenderer.invoke('amp:list-test-reports', workspace, taskId) as Promise<import('../shared/task-types').CodingTestReportView[]>,
  listBrowserResults: async (workspace, taskId) => ipcRenderer.invoke('amp:list-browser-results', workspace, taskId) as Promise<import('../shared/task-types').BrowserResultView[]>,
  listCuaObservations: async (workspace, taskId) => ipcRenderer.invoke('amp:list-cua-observations', workspace, taskId) as Promise<import('../shared/task-types').CuaObservationView[]>,
  listPcbDeliveries: async (workspace, taskId) => ipcRenderer.invoke('amp:list-pcb-deliveries', workspace, taskId) as Promise<import('../shared/task-types').PcbDeliveryView[]>,
  openPcbProject: async (workspace, deliveryId) => { await ipcRenderer.invoke('amp:open-pcb-project', workspace, deliveryId) },
  getArtifact: async (workspace, artifactId) => ipcRenderer.invoke('amp:get-artifact', workspace, artifactId) as Promise<import('../shared/task-types').ArtifactDetail | null>,
  openArtifact: async (workspace, artifactId) => { await ipcRenderer.invoke('amp:open-artifact', workspace, artifactId) },
}
contextBridge.exposeInMainWorld('amp', bridge)
