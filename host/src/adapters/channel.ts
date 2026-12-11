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
import { randomUUID } from 'node:crypto'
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

export async function deliverTaskEvent(db: DatabaseSync, workspace: string, taskId: string, text: string, send: (conversationId: string, text: string, notificationId: string) => Promise<void>): Promise<string> {
  const route = db.prepare(`SELECT r.conversation_id FROM channel_routes r JOIN tasks t ON t.id = r.task_id
    WHERE r.task_id = ? AND t.workspace = ?`).get(taskId, workspace)
  if (!route) throw new Error('CHANNEL_ROUTE_NOT_FOUND')
  const id = randomUUID()
  db.prepare("INSERT INTO channel_notifications (id, task_id, conversation_id, text, status) VALUES (?, ?, ?, ?, 'pending')").run(id, taskId, String(route.conversation_id), text)
  await retryNotification(db, workspace, id, send)
  return id
}

export interface ChannelNotification { id: string; taskId: string; conversationId: string; text: string; status: 'pending' | 'delivered'; attempts: number }

export function getNotification(db: DatabaseSync, workspace: string, id: string): ChannelNotification | null {
  const row = db.prepare(`SELECT n.* FROM channel_notifications n JOIN tasks t ON t.id = n.task_id
    WHERE n.id = ? AND t.workspace = ?`).get(id, workspace)
  if (!row) return null
  return { id, taskId: String(row.task_id), conversationId: String(row.conversation_id), text: String(row.text), status: row.status === 'delivered' ? 'delivered' : 'pending', attempts: Number(row.attempts) }
}

export async function retryNotification(db: DatabaseSync, workspace: string, id: string, send: (conversationId: string, text: string, notificationId: string) => Promise<void>): Promise<void> {
  const notification = getNotification(db, workspace, id)
  if (!notification) throw new Error('NOTIFICATION_NOT_FOUND')
  if (notification.status === 'delivered') return
  db.prepare('UPDATE channel_notifications SET attempts = attempts + 1 WHERE id = ?').run(id)
  try {
    await send(notification.conversationId, notification.text, id)
    db.prepare("UPDATE channel_notifications SET status = 'delivered' WHERE id = ?").run(id)
  } catch {
    db.prepare("UPDATE channel_notifications SET status = 'pending' WHERE id = ?").run(id)
  }
}

export interface ChannelAccount { userId: string; workspace: string }

export function bindVerifiedAccount(db: DatabaseSync, platform: string, accountId: string, userId: string, workspace: string, verified: boolean): void {
  if (!verified) throw new Error('ACCOUNT_NOT_VERIFIED')
  if (![platform, accountId, userId, workspace].every(value => value.trim().length > 0)) throw new Error('INVALID_ACCOUNT_BINDING')
  db.prepare(`INSERT INTO channel_accounts (platform, account_id, user_id, workspace) VALUES (?, ?, ?, ?)
    ON CONFLICT (platform, account_id) DO UPDATE SET user_id = excluded.user_id, workspace = excluded.workspace`).run(platform, accountId, userId, workspace)
}

export function resolveAccount(db: DatabaseSync, platform: string, accountId: string): ChannelAccount | null {
  const row = db.prepare('SELECT user_id, workspace FROM channel_accounts WHERE platform = ? AND account_id = ?').get(platform, accountId)
  return row ? { userId: String(row.user_id), workspace: String(row.workspace) } : null
}
