export type Intent = 'chat' | 'analyze' | 'plan' | 'execute' | 'review' | 'restore'
export interface TextPart { kind: 'text'; text: string }
export type DisplayPart = TextPart | { kind: 'unsupported'; originalKind: string }
export interface Submit {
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
export type ConversationRequest = Submit
  | { version: 1; command: 'conversation.create'; requestId: string; title: string }
  | { version: 1; command: 'conversation.continue'; requestId: string; taskId: string }
  | { version: 1; command: 'conversation.list' }
  | { version: 1; command: 'conversation.snapshot'; conversationId: string; before: number | null; limit: number }
  | { version: 1; command: 'conversation.events'; conversationId: string; after: number; limit: number }
  | { version: 1; command: 'conversation.receipt'; requestId: string }
export interface Conversation {
  id: string
  title: string
  branchId: string
  revision: number
  headMessageId: string | null
  sourceTaskId: string | null
}
export interface Message {
  id: string
  parentId: string | null
  turnId: string
  role: 'user' | 'assistant' | 'tool' | 'system'
  seq: number
  parts: DisplayPart[]
}
export interface Turn { id: string; intent: Intent; status: 'queued' }
export interface Accepted {
  conversationId: string
  branchId: string
  turnId: string
  messageId: string
  revision: number
  cursor: number
}
export type Receipt = { kind:'created'; conversation: Conversation } | { kind:'accepted'; accepted: Accepted }
export type ConversationEvent = { seq: number; kind: 'conversation.created'; conversationId: string }
  | { seq: number; kind: 'turn.accepted'; conversationId: string; turnId: string; messageId: string }
export type ConversationResult = Receipt
  | { kind:'receipt'; receipt: Receipt | null }
  | { kind:'list'; conversations: Conversation[] }
  | { kind:'snapshot'; conversation: Conversation; cursor: number; messages: Message[]; turns: Turn[]; hasMore: boolean }
  | { kind:'events'; events: ConversationEvent[]; cursor: number; hasMore: boolean }
