import type { ConversationBridge } from './conversation'
import type { TaskBridge } from './task-types'

export interface HostHealth { service: 'amp-host'; version: string; piVersion: string; pid: number; url: string }
export type HostStatus = { state: 'starting' } | { state: 'ready'; workspace?: string; health: HostHealth } | { state: 'failed'; message: string }
export interface AmpBridge extends TaskBridge, ConversationBridge { getHostStatus: () => Promise<HostStatus>; onHostStatus: (listener: (status: HostStatus) => void) => () => void }

declare global { interface Window { amp: AmpBridge } }
