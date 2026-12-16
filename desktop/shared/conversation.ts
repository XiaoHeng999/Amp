import type { ConversationRequest, ConversationResult } from '../../contracts/conversation'
export interface ConversationBridge {
  conversation(workspace: string, request: ConversationRequest): Promise<ConversationResult>
}
