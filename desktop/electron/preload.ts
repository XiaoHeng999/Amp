import type { Conversation, ConversationEvent, ConversationResult, Message, Receipt, Turn } from '../../contracts/conversation'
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

// Sandboxed preload cannot require local runtime modules.
function invalid(): never { throw new Error('Invalid conversation response') }
function identifier(value: unknown): string {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value) ? value : invalid()
}
function optionalId(value: unknown) { return value === null ? null : identifier(value) }
function sequence(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}
function conversation(value: unknown): Conversation {
  if (!record(value) || typeof value.title !== 'string') return invalid()
  return { ...(value.pinned===true?{pinned:true}:{}),id:identifier(value.id),title:value.title,branchId:identifier(value.branchId),revision:sequence(value.revision),
    headMessageId:optionalId(value.headMessageId),sourceTaskId:optionalId(value.sourceTaskId) }
}
function receipt(value: unknown): Receipt {
  if (!record(value)) return invalid()
  if (value.kind === 'created') return {kind:value.kind,conversation:conversation(value.conversation)}
  const a = value.accepted
  if (value.kind !== 'accepted' || !record(a)) return invalid()
  return {kind:value.kind,accepted:{conversationId:identifier(a.conversationId),branchId:identifier(a.branchId),
    turnId:identifier(a.turnId),messageId:identifier(a.messageId),revision:sequence(a.revision),cursor:sequence(a.cursor)}}
}
function message(value: unknown): Message {
  if (!record(value) || !Array.isArray(value.parts)) return invalid()
  const state = value.state ?? 'final'
  if (state!=='streaming' && state!=='partial' && state!=='final') return invalid()
  const role = value.role
  if (role !== 'user' && role !== 'assistant' && role !== 'tool' && role !== 'system') return invalid()
  const candidates=Array.isArray(value.candidates)?value.candidates.map((item:unknown)=>{
    if(!record(item)) return invalid()
    return {id:identifier(item.id),branchId:identifier(item.branchId),tokens:item.tokens===null?null:sequence(item.tokens)}
  }):undefined
  return {...(candidates?{candidates}:{}),...(value.originId?{originId:identifier(value.originId)}:{}),id:identifier(value.id),parentId:optionalId(value.parentId),role,state,callId:optionalId(value.callId ?? null),turnId:identifier(value.turnId),seq:sequence(value.seq),
    parts:value.parts.map((p: unknown) => {
      if (!record(p) || typeof p.kind !== 'string' || !p.kind) return invalid()
      if (p.kind !== 'text') return {kind:'unsupported',originalKind:p.kind}
      if (typeof p.text !== 'string') return invalid()
      return {kind:'text',text:p.text}
    })}
}
function turn(value: unknown): Turn {
  if (!record(value)) return invalid()
  const status = value.status
  if (status!=='queued' && status!=='running' && status!=='done' && status!=='failed' && status!=='interrupted' && status!=='cancelled' && status!=='waiting_for_user') return invalid()
  const outcome = value.outcome ?? null
  if (outcome!==null && typeof outcome!=='string') return invalid()
  const intent = value.intent
  if (intent !== 'chat' && intent !== 'analyze' && intent !== 'plan' && intent !== 'execute' && intent !== 'review' && intent !== 'restore') return invalid()
  const queued=value.queue
  const queue=record(queued)&&typeof queued.hold==='string'&&typeof queued.movable==='boolean'?{hold:queued.hold,movable:queued.movable}:undefined
  const base = {...(value.inherited===true?{inherited:true}:{}),...(queue?{queue}:{}),id:identifier(value.id),status,outcome,intent} satisfies Turn
  if (Array.isArray(value.sources)) {
    const sources=value.sources.map((s:unknown)=>{
      if(!record(s) || typeof s.path!=='string' || typeof s.digest!=='string') return invalid()
      return {path:s.path,digest:s.digest,bytes:sequence(s.bytes),elapsedMs:sequence(s.elapsedMs)}
    })
    if (record(value.plan) && Array.isArray(value.plan.steps)) {
      const steps=value.plan.steps.map((s:unknown)=>{
        if(!record(s) || typeof s.target!=='string'||typeof s.goal!=='string') return invalid()
        const roots = s.readRoots
        if (roots !== undefined && (!Array.isArray(roots) || roots.length > 6 ||
          !roots.every((path: unknown): path is string => typeof path === 'string' && path.length > 0))) return invalid()
        if(s.patchDraft!==undefined && typeof s.patchDraft!=='boolean') return invalid()
        if(s.checkId!==undefined && (s.checkId!=='training-rate' || !s.patchDraft || s.target!=='src/config.py')) return invalid()
        if(s.submitForApproval!==undefined && (typeof s.submitForApproval!=='boolean' || (s.submitForApproval && !s.patchDraft))) return invalid()
        return {...(s.submitForApproval?{submitForApproval:true}:{}),...(s.checkId?{checkId:'training-rate' as const}:{}),...(s.patchDraft?{patchDraft:true}:{}),goal:s.goal,target:s.target,after:sequence(s.after),...(roots?.length ? {readRoots:roots} : {})}
      })
      return {...base,sources,plan:{steps,version:sequence(value.plan.version)}}
    }
    return {...base,sources}
  }
  if (status!=='waiting_for_user') return base
  const q = value.question
  if (!record(q) || !Array.isArray(q.options) || q.id!==base.id) return invalid()
  return {...base,question:{id:base.id,options:q.options.map((item:unknown)=>{
    if (!record(item) || typeof item.path!=='string') return invalid()
    return {path:item.path,version:sequence(item.version),digest:identifier(item.digest),artifactId:identifier(item.artifactId)}
  })}}
}
function conversationEvent(value: unknown): ConversationEvent {
  if (!record(value)) return invalid()
  const base = {seq:sequence(value.seq),conversationId:identifier(value.conversationId)}
  if (value.kind === 'conversation.created'||value.kind==='branch.changed') return {...base,kind:value.kind}
  if (value.kind==='queue.changed'||value.kind==='turn.started'||value.kind==='model.started'||value.kind==='message.delta'||value.kind==='turn.finished') {
    if (value.body!==null && typeof value.body!=='string') return invalid()
    return {...base,kind:value.kind,turnId:identifier(value.turnId),messageId:identifier(value.messageId),callId:optionalId(value.callId),
      offset:value.offset===null?null:sequence(value.offset),body:value.body}
  }
  if (value.kind !== 'turn.accepted') return invalid()
  return {...base,kind:value.kind,turnId:identifier(value.turnId),messageId:identifier(value.messageId)}
}
function conversationResult(value: unknown): ConversationResult {
  if (!record(value)) return invalid()
  const {kind,hasMore} = value
  if(kind==='draftDiff') {
    if(typeof value.diff!=='string'||value.diff.length>8192||typeof value.truncated!=='boolean'||
      !sequence(value.version)||value.truncated!==(value.diff==='')) return invalid()
    return {kind,candidateId:identifier(value.candidateId),version:sequence(value.version),diff:value.diff,
      truncated:value.truncated,added:value.added===null?null:sequence(value.added),removed:value.removed===null?null:sequence(value.removed)}
  }
  if(kind==='restored' && Array.isArray(value.items)) return {kind,items:value.items.map((r:unknown)=>{
    if(!record(r)||typeof r.status!=='string') return invalid()
    return {source:identifier(r.source),status:r.status}
  })}
  if(kind==='checkpoints'&&Array.isArray(value.items)&&Array.isArray(value.effects)) {
    const effects=value.effects.map((e:unknown)=>typeof e==='string'?e:invalid())
    const items=value.items.map((r:unknown)=>{
      if(!record(r)||typeof r.turn!=='string'||typeof r.target!=='string'||typeof r.diff!=='string'||typeof r.reason!=='string'||
        typeof r.restoredFrom!=='string') return invalid()
      return {source:identifier(r.source),taskId:identifier(r.taskId),turn:r.turn,restoredFrom:r.restoredFrom,target:r.target,
        steps:sequence(r.steps),from:identifier(r.from),to:identifier(r.to),version:sequence(r.version),diff:r.diff,
        before:r.before===null?null:sequence(r.before),after:r.after===null?null:sequence(r.after),reason:r.reason}
    })
    return {kind,id:identifier(value.id),expires:sequence(value.expires),items,effects}
  }
  if (kind==='models' && Array.isArray(value.models)) return {kind,models:value.models.map((model:unknown)=>{
    if (!record(model) || typeof model.provider!=='string' || typeof model.model!=='string') return invalid()
    return {provider:model.provider,model:model.model}
  })}
  if (kind === 'created' || kind === 'accepted') return receipt(value)
  if (kind === 'receipt') return {kind,receipt:value.receipt === null ? null : receipt(value.receipt)}
  if(kind==='work' && Array.isArray(value.items)) return {kind,items:value.items.map((item:unknown)=>{
    if (!record(item) || typeof item.title!=='string' || typeof item.status!=='string' || typeof item.blocked!=='boolean' ||
      typeof item.messageId!=='string' || typeof item.planId!=='string' || typeof item.turnId!=='string') return invalid()
    const d=item.draft
    if(d!==undefined && (!record(d) || typeof d.digest!=='string' || !/^[a-f0-9]{64}$/.test(d.digest) ||
      !sequence(d.version) || item.status!=='waiting')) return invalid()
    const c=record(d)?d.check:undefined
    if(c!=null && (!record(c) || !sequence(c.version) || !sequence(c.attempt) || sequence(c.attempt)>2)) return invalid()
    const check=record(c)?{version:sequence(c.version),attempt:sequence(c.attempt)}:null
    const draft=record(d) && typeof d.digest==='string' ? {candidateId:identifier(d.candidateId),version:sequence(d.version),
      digest:d.digest,...(c===undefined?{}:{check})}:undefined
    const g=item.guidance
    const guidance=record(g)&&typeof g.text==='string'&&typeof g.applied==='boolean'?{text:g.text,applied:g.applied,missed:g.missed===true}:undefined
    return {...(draft?{draft}:{}),...(guidance?{guidance}:{}),branchId:identifier(item.branchId),scheduled:item.scheduled===true,taskId:identifier(item.taskId),messageId:item.messageId,planId:item.planId,turnId:item.turnId,title:item.title,status:item.status,blocked:item.blocked,
      position:sequence(item.position),reads:sequence(item.reads),calls:sequence(item.calls),elapsedMs:sequence(item.elapsedMs)}
  })}
  if(kind==='files' && Array.isArray(value.items)) return {kind,items:value.items.map((item:unknown)=>{
    if (!record(item)||typeof item.name!=='string'||typeof item.directory!=='boolean') return invalid()
    return {name:item.name,directory:item.directory}
  })}
  if (kind==='hits' && Array.isArray(value.hits)) return {kind,hits:value.hits.map((h:unknown)=>{
    if (!record(h) || typeof h.excerpt!=='string') return invalid()
    return {conversationId:identifier(h.conversationId),messageId:identifier(h.messageId),branchId:identifier(h.branchId),excerpt:h.excerpt}
  })}
  if (kind === 'list' && Array.isArray(value.conversations)) return {kind,conversations:value.conversations.map(conversation)}
  if (typeof hasMore !== 'boolean') return invalid()
  const cursor = sequence(value.cursor)
  if (kind === 'events' && Array.isArray(value.events)) return {kind,cursor,hasMore,events:value.events.map(conversationEvent)}
  if (kind === 'snapshot' && Array.isArray(value.messages) && Array.isArray(value.turns)) {
    return {kind,cursor,hasMore,deliveries:Array.isArray(value.deliveries)?value.deliveries.map((d:unknown)=>{
      if(!record(d)||typeof d.path!=='string'||typeof d.digest!=='string'||(d.original!==null&&typeof d.original!=='string')) return invalid()
      return {path:d.path,version:sequence(d.version),digest:d.digest,previous:d.previous===null?null:sequence(d.previous),original:d.original}
    }):[],branches:Array.isArray(value.branches)?value.branches.map((b:unknown)=>{
      if(!record(b)||typeof b.operation!=='string') return invalid()
      return {id:identifier(b.id),parent:optionalId(b.parent),originId:optionalId(b.originId),operation:b.operation}
    }):[],conversation:conversation(value.conversation),messages:value.messages.map(message),turns:value.turns.map(turn)}
  }
  return invalid()
}

const bridge: AmpBridge = {
  conversation: async (workspace,request) => conversationResult(await ipcRenderer.invoke('amp:conversation',workspace,request)),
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
  onConversationChange: listener=>{
    const handler=(_event:IpcRendererEvent,id:unknown)=>{if(typeof id==='string') listener(id)}
    ipcRenderer.on('amp:conversation-changed',handler)
    return ()=>{ipcRenderer.removeListener('amp:conversation-changed',handler)}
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
