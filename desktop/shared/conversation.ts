import type { ConversationRequest, ConversationResult } from '../../contracts/conversation'
export interface ConversationBridge {
  onConversationChange(listener:(id:string)=>void):()=>void
  conversation(workspace: string, request: ConversationRequest): Promise<ConversationResult>
}
