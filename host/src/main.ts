import { isAbsolute } from 'node:path'
import { prepareConfig } from './config.js'
import { startHost } from './server.js'
import { loadPi } from './pi.js'

async function main(): Promise<void> {
  const config = await prepareConfig(process.argv.slice(2))
  const host = await startHost(config)
  // Only the parent process can register roots. HTTP clients cannot grant access.
  const roots = config.workspaces
  if (roots) process.on('message', (message: unknown) => {
    if (!message || typeof message !== 'object' || !('type' in message) || message.type !== 'workspace.register'
      || !('id' in message) || typeof message.id !== 'string' || !/^[a-f0-9-]{36}$/.test(message.id)
      || !('root' in message) || typeof message.root !== 'string' || !isAbsolute(message.root)) return
    roots.set(message.id, message.root)
    process.send?.({ type: 'workspace.registered', id: message.id })
  })
  console.log(JSON.stringify({ service: 'amp-host', pid: process.pid, piVersion: loadPi().version, dataDir: config.dataDir, url: host.url }))
  let closing = false
  const stop = (): void => {
    if (closing) return
    closing = true
    if (process.connected) process.disconnect?.()
    host.close().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  process.on('message', (message: unknown) => { if (message === 'shutdown') { stop() } })
  process.once('disconnect', stop)
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
