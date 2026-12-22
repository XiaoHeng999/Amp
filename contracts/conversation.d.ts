export type Intent = 'chat' | 'analyze' | 'plan' | 'execute' | 'review' | 'restore'
export interface TextPart { kind: 'text'; text: string }
export type DisplayPart = TextPart | { kind: 'unsupported'; originalKind: string }
export interface ReferenceOption {artifactId:string; path:string; version:number; digest:string}
export interface Source {path:string;digest:string;bytes:number;elapsedMs:number}
export interface PlanStep {goal:string;target:string;after:number;readRoots?:string[];patchDraft?:boolean;submitForApproval?:boolean;checkId?:'training-rate'}
export interface HistoryAction {op:'edit'|'regenerate'|'retry'|'continue';messageId:string}
export interface Submit {
  history?:HistoryAction
  taskQuestion?:string
  launch?:{planId:string;positions:number[]}
  steps?:PlanStep[]
  sources?:string[]
  artifactIds?: string[]
  replyTo?: {questionId:string;artifactId:string}
  version: 1
  command: 'turn.submit'
  requestId: string
  conversationId: string
  branchId: string
  expectedHead: string | null
  revision: number
  intent: Intent
  parts: TextPart[]
}
export interface WorkItem {
  draft?:{candidateId:string;version:number;digest:string;check?:{version:number;attempt:number}|null}
  branchId:string
  taskId:string;turnId:string;messageId:string;planId:string;title:string;status:string;position:number
  scheduled?:boolean
  guidance?:{text:string;applied:boolean;missed:boolean}
  blocked:boolean;reads:number;calls:number;elapsedMs:number
}
export interface QueueChange {
  version:1;command:'queue.change';conversationId:string;turnId:string;revision:number
  op:'pause'|'resume'|'edit'|'withdraw'|'up'|'down'|'confirm';text?:string
}
export interface BranchChange {
  version:1;command:'branch.change';requestId:string;conversationId:string;branchId:string;revision:number
  op:'fork'|'switch';target:string
}
export interface Branch {id:string;parent:string|null;originId:string|null;operation:string}
export interface RestoreFile {
  source:string;taskId:string;turn:string;restoredFrom:string;target:string;steps:number;from:string;to:string
  version:number;diff:string;before:number|null;after:number|null;reason:string
}
export interface RestorePreview {kind:'checkpoints';id:string;expires:number;items:RestoreFile[];effects:string[]}
export interface RestoreResult {kind:'restored';items:{source:string;status:string}[]}
export type RestoreCommand =
  | {version:1;command:'checkpoint.preview';taskId:string;branchId?:string}
  | {version:1;command:'checkpoint.apply';id:string;selected:string[];deletions:string[]}
  | {version:1;command:'checkpoint.receipt';id:string}
export type ConversationRequest = Submit | RestoreCommand | BranchChange | QueueChange
  | {version:1;command:'work.preview';taskId:string;branchId:string;candidateId:string;draftVersion:number}
  | {version:1;command:'work.schedule';taskId:string;enable:boolean}
  | {version:1;command:'work.guide';requestId:string;taskId:string;text:string}
  | {version:1;command:'conversation.work';conversationId:string}
  | {version:1;command:'project.browse';folder:string}
  | {version:1;command:'turn.stop'|'turn.cancel';conversationId:string;turnId:string}
  | {version:1;command:'conversation.edit';conversationId:string;change:{title:string}|{pinned:boolean}|{archived:boolean}}
  | {version:1;command:'conversation.search';text:string}
  | { version:1; command:'conversation.models' }
  | { version: 1; command: 'conversation.create'; requestId: string; title: string }
  | { version: 1; command: 'conversation.continue'; requestId: string; taskId: string }
  | { version: 1; command: 'conversation.list'; archived?:boolean }
  | { version: 1; command: 'conversation.snapshot'; conversationId: string; before: number | null; limit: number }
  | { version: 1; command: 'conversation.events'; conversationId: string; after: number; limit: number }
  | { version: 1; command: 'conversation.receipt'; requestId: string }
export interface Conversation {
  pinned?:boolean
  id: string
  title: string
  branchId: string
  revision: number
  headMessageId: string | null
  sourceTaskId: string | null
}
export interface Message {
  candidates?:{id:string;branchId:string;tokens:number|null}[]
  originId?:string
  id: string
  state?: 'streaming' | 'partial' | 'final'
  callId?: string | null
  parentId: string | null
  turnId: string
  role: 'user' | 'assistant' | 'tool' | 'system'
  seq: number
  parts: DisplayPart[]
}
export interface Turn { inherited?:boolean; queue?:{hold:string;movable:boolean}; plan?:{version:number;steps:PlanStep[]}; sources?:Source[]; question?: {id:string;options:ReferenceOption[]}; id: string; intent: Intent; status: 'queued' | 'running' | 'done' | 'failed' | 'interrupted' | 'cancelled' | 'waiting_for_user'; outcome?: string | null }
export interface Accepted {
  conversationId: string
  branchId: string
  turnId: string
  messageId: string
  revision: number
  cursor: number
}
export type Receipt = { kind:'created'; conversation: Conversation } | { kind:'accepted'; accepted: Accepted }
export type ConversationEvent = { seq: number; kind: 'conversation.created'|'branch.changed'; conversationId: string }
  | { seq: number; kind: 'turn.accepted'; conversationId: string; turnId: string; messageId: string }
  | { seq:number; kind:'queue.changed'|'turn.started'|'model.started'|'message.delta'|'turn.finished'; conversationId:string; turnId:string; messageId:string; callId:string|null; offset:number|null; body:string|null }
export type ConversationResult = Receipt | RestorePreview | RestoreResult
  | {kind:'draftDiff';candidateId:string;version:number;diff:string;truncated:boolean;added:number|null;removed:number|null}
  | {kind:'work';items:WorkItem[]}
  | {kind:'files';items:{name:string;directory:boolean}[]}
  | {kind:'hits';hits:{conversationId:string;messageId:string;branchId:string;excerpt:string}[]}
  | { kind:'models'; models:{provider:string;model:string}[] }
  | { kind:'receipt'; receipt: Receipt | null }
  | { kind:'list'; conversations: Conversation[] }
  | { kind:'snapshot'; branches?:Branch[]; deliveries?:{path:string;version:number;digest:string;previous:number|null;original:string|null}[]; conversation: Conversation; cursor: number; messages: Message[]; turns: Turn[]; hasMore: boolean }
  | { kind:'events'; events: ConversationEvent[]; cursor: number; hasMore: boolean }
