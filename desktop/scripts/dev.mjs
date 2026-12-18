import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

if (existsSync('.electron-cache')) process.env.electron_config_cache ??= resolve('.electron-cache')
const { default: electron } = await import('electron')
const server = await createServer({ server: { strictPort: false } })
try {
  await server.listen()
  const address = server.httpServer.address()
  if (!address || typeof address === 'string') throw new Error('Missing Vite port')
  server.printUrls()
  const child = spawn(electron, ['.'], {
    env: { ...process.env, AMP_DEV_PORT: String(address.port) },
    stdio: 'inherit',
  })
  const [code] = await once(child, 'exit')
  process.exitCode = code ?? 1
} finally {
  await server.close()
}
