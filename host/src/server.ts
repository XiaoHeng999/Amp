import { bindMcp } from './adapters/mcp-access.js'
import { ChatWorker, recoverChat } from "./conversations/worker.js"
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { loadPi } from './pi.js'
import type { HostConfig } from './config.js'
import { openDatabase } from './storage/database.js'
import { handleTaskApi } from './task-api.js'
import { recoverInterruptedRuns } from './tasks/resume-service.js'
import { recoverActions } from './tools/recover-actions.js'
import { processOverdueTriggers } from './tasks/scheduler.js'

export async function startHost(config: HostConfig): Promise<{ url: string; close: () => Promise<void> }> {
  const pi = loadPi()
  const metadata: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  if (typeof metadata !== 'object' || metadata === null || !('version' in metadata) || typeof metadata.version !== 'string') throw new Error('Invalid Host version')
  const health = { service: 'amp-host', version: metadata.version, pid: process.pid, piVersion: pi.version }
  const db = openDatabase(config.dataDir)
  if (config.mcp) bindMcp(db,config.mcp)
  db.exec('DELETE FROM work_schedule')
  recoverActions(db)
  recoverInterruptedRuns(db)
  recoverChat(db)
  const chat = new ChatWorker(db)
  processOverdueTriggers(db, new Date().toISOString())
  const pending=new Set<Promise<void>>()
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Cache-Control', 'no-store')
    if (request.url !== '/health') {
      const requestJob=handleTaskApi(db, request, response, config.token, config.workspaceRoot, config.model, config.models, config.workspaces, chat).then(handled => { if (!handled) response.writeHead(404).end('{}') }).catch((error: unknown) => {
        console.error('Task API error', error)
        if (!response.headersSent) response.writeHead(500).end(JSON.stringify({ code: 'INTERNAL_ERROR' }))
      }).finally(()=>pending.delete(requestJob))
      pending.add(requestJob)
      return
    }
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); response.writeHead(405).end('{}'); return }
    response.end(JSON.stringify(health))
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
    })
  } catch (error) { db.close(); throw error }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing Host address')
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise<void>((resolve, reject) => {
    db.exec('DELETE FROM work_schedule')
    const drained = Promise.all([chat.close(),...pending])
    server.close(error => { void drained.then(() => { recoverChat(db); db.close(); if (error) reject(error); else resolve() },reject) })
    server.closeAllConnections()
  }) }
}
