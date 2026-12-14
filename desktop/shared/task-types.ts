export interface TaskSnapshot { id: string; workspace: string; goal: string; version: number; status: string }
export interface TaskEvent { taskId: string; seq: number; kind: string; text: string }
export interface CreateResult { taskId: string; version: number }
export interface WaitingQuestion { id: string; text: string }
export interface ActionView { actionId: string; taskId: string; target: string; status: string; result: string | null; attemptCount: number; original: { kind: string; digest: string; base64: string | null }; proposed: { digest: string; base64: string | null } }
export interface ArtifactView { id: string; taskId: string; stepId: string; runId: string; actionId: string; target: string; originalId: string; actualId: string; version: number; createdAt: string }
export interface ArtifactDetail extends ArtifactView { diff: string; original: { kind: string; digest: string; base64: string | null }; actual: { digest: string; base64: string } }
export interface PreviewJobView { id: string; projectVersion: number; status: string; resultId: string | null; error: string | null }
export interface CodingTestReportView { id: string; taskId: string; changeSetId: string; exitCode: number | null; stdout: string; stderr: string; failures: string[]; diff: string }
export interface BrowserResultView { id: string; taskId: string; sourceUrl: string; resultUrl: string; screenshotId: string; base64: string }
export interface CuaObservationView { runId: string; windowId: string; windowTitle: string; beforeId: string; beforeBase64: string; afterId: string | null; afterBase64: string | null }
export interface PcbDeliveryView { id: string; taskId: string; version: number; previewBase64: string; issues: { code: string; detail: string }[]; files: { name: string; base64: string }[] }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseCreateResult(value: unknown): CreateResult {
  if (!record(value) || typeof value.taskId !== 'string' || !value.taskId || value.version !== 1) throw new Error('Invalid create response')
  return { taskId: value.taskId, version: 1 }
}

export function parseTask(value: unknown): TaskSnapshot {
  if (!record(value) || typeof value.id !== 'string' || typeof value.workspace !== 'string' || typeof value.goal !== 'string' || typeof value.version !== 'number' || typeof value.status !== 'string') throw new Error('Invalid task response')
  return { id: value.id, workspace: value.workspace, goal: value.goal, version: value.version, status: value.status }
}

export function parseEvents(value: unknown): TaskEvent[] {
  if (!Array.isArray(value)) throw new Error('Invalid event response')
  return value.map((item: unknown) => {
    if (!record(item) || typeof item.taskId !== 'string' || !Number.isSafeInteger(item.seq) || typeof item.seq !== 'number' || typeof item.kind !== 'string' || typeof item.text !== 'string') throw new Error('Invalid event response')
    return { taskId: item.taskId, seq: item.seq, kind: item.kind, text: item.text }
  })
}

export interface TaskBridge {
  getPending: (workspace: string, taskId: string) => Promise<{ taskId: string; taskVersion: number; latestActionId: string | null; actionIds: string[]; questionIds: string[] }>
  chooseWorkspace: () => Promise<string | null>
  createTask: (workspace: string, goal: string, requestId: string) => Promise<CreateResult>
  getTask: (workspace: string, taskId: string) => Promise<TaskSnapshot | null>
  listTasks: (workspace: string) => Promise<TaskSnapshot[]>
  getEvents: (workspace: string, taskId: string, afterSeq: number) => Promise<TaskEvent[]>
  getQuestions: (workspace: string, taskId: string) => Promise<WaitingQuestion[]>
  getAction: (workspace: string, actionId: string) => Promise<ActionView | null>
  getActionPreview: (workspace: string, actionId: string) => Promise<string>
  sendCommand: (workspace: string, command: string, fields: Record<string, string>) => Promise<void>
  listArtifacts: (workspace: string, taskId: string) => Promise<ArtifactView[]>
  listPreviews: (workspace: string, taskId: string) => Promise<PreviewJobView[]>
  getPreviewImage: (workspace: string, jobId: string) => Promise<string>
  openPreviewProject: (workspace: string, jobId: string) => Promise<void>
  listTestReports: (workspace: string, taskId: string) => Promise<CodingTestReportView[]>
  listBrowserResults: (workspace: string, taskId: string) => Promise<BrowserResultView[]>
  listCuaObservations: (workspace: string, taskId: string) => Promise<CuaObservationView[]>
  listPcbDeliveries: (workspace: string, taskId: string) => Promise<PcbDeliveryView[]>
  openPcbProject: (workspace: string, deliveryId: string) => Promise<void>
  getArtifact: (workspace: string, artifactId: string) => Promise<ArtifactDetail | null>
  openArtifact: (workspace: string, artifactId: string) => Promise<void>
}
