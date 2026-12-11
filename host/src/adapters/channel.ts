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
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../storage/snapshots.js'


export interface ChannelFile { platformFileId: string; name: string; digest: string; bytes: Buffer }

export function attachChannelFile(db: DatabaseSync, workspace: string, taskId: string, platformFileId: string, name: string, bytes: Buffer): ChannelFile {
  if (!platformFileId.trim() || !name.trim() || name.includes('/') || name.includes('\\') || bytes.length > 16 * 1024 * 1024) throw new Error('INVALID_CHANNEL_FILE')
  db.exec('BEGIN IMMEDIATE')
  try {
    const task = db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
    if (!task) throw new Error('TASK_NOT_FOUND')
    const snapshot = saveBytes(db, bytes)
    db.prepare('INSERT INTO channel_files (task_id, platform_file_id, name, snapshot_id) VALUES (?, ?, ?, ?)').run(taskId, platformFileId, name, snapshot.id)
    db.exec('COMMIT')
    return { platformFileId, name, digest: snapshot.id, bytes: Buffer.from(bytes) }
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function getChannelFile(db: DatabaseSync, workspace: string, taskId: string, platformFileId: string): ChannelFile | null {
  const row = db.prepare(`SELECT f.name, f.snapshot_id FROM channel_files f JOIN tasks t ON t.id = f.task_id
    WHERE f.task_id = ? AND t.workspace = ? AND f.platform_file_id = ?`).get(taskId, workspace, platformFileId)
  if (!row) return null
  const snapshot = getSnapshot(db, String(row.snapshot_id))
  if (!snapshot?.bytes) throw new Error('MISSING_CHANNEL_FILE')
  return { platformFileId, name: String(row.name), digest: snapshot.id, bytes: snapshot.bytes }
}

export function registerChannelRoute(db: DatabaseSync, workspace: string, taskId: string, source: ChannelRequest['source']): void {
  const task = db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)
  if (!task) throw new Error('TASK_NOT_FOUND')
  if (![source.platform, source.accountId, source.conversationId, source.messageId].every(value => value.trim().length > 0)) throw new Error('INVALID_PLATFORM_MESSAGE')
  db.prepare('INSERT INTO channel_routes (task_id, platform, account_id, conversation_id, message_id) VALUES (?, ?, ?, ?, ?)').run(taskId, source.platform, source.accountId, source.conversationId, source.messageId)
}

export async function deliverTaskEvent(db: DatabaseSync, workspace: string, taskId: string, text: string, send: (conversationId: string, text: string) => Promise<void>): Promise<void> {
  const route = db.prepare(`SELECT r.conversation_id FROM channel_routes r JOIN tasks t ON t.id = r.task_id
    WHERE r.task_id = ? AND t.workspace = ?`).get(taskId, workspace)
  if (!route) throw new Error('CHANNEL_ROUTE_NOT_FOUND')
  await send(String(route.conversation_id), text)
}
