export interface PlatformTextMessage {
  platform: string
  accountId: string
  conversationId: string
  messageId: string
  text: string
}

export interface ChannelRequest {
  workspace: string
  requestId: string
  goal: string
  source: Omit<PlatformTextMessage, 'text'>
}

export function mapTextMessage(message: PlatformTextMessage, workspace: string): ChannelRequest {
  if (![message.platform, message.accountId, message.conversationId, message.messageId, message.text, workspace].every(value => typeof value === 'string' && value.trim().length > 0)) throw new Error('INVALID_PLATFORM_MESSAGE')
  return {
    workspace,
    requestId: `${message.platform}:${message.messageId}`,
    goal: message.text,
    source: { platform: message.platform, accountId: message.accountId, conversationId: message.conversationId, messageId: message.messageId },
  }
}
