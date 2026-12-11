import { prepareConfig } from './config.js'
import { startHost } from './server.js'
import { loadPi } from './pi.js'

async function main(): Promise<void> {
  const config = await prepareConfig(process.argv.slice(2))
  const host = await startHost(config)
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
