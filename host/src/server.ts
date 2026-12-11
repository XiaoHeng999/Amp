import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { loadPi } from './pi.js'
import type { HostConfig } from './config.js'

export async function startHost(config: HostConfig): Promise<{ url: string; close: () => Promise<void> }> {
  const pi = loadPi()
  const metadata: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
  if (typeof metadata !== 'object' || metadata === null || !('version' in metadata) || typeof metadata.version !== 'string') throw new Error('Invalid Host version')
  const health = { service: 'amp-host', version: metadata.version, pid: process.pid, piVersion: pi.version }
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Cache-Control', 'no-store')
    if (request.url !== '/health') { response.writeHead(404).end('{}'); return }
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); response.writeHead(405).end('{}'); return }
    response.end(JSON.stringify(health))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing Host address')
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise<void>((resolve, reject) => {
    server.close(error => { if (error) reject(error); else resolve() })
    server.closeAllConnections()
  }) }
}
