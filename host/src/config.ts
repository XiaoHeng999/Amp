import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

export interface HostConfig { dataDir: string; port: number; token?: string; workspaceRoot?: string }

export async function prepareConfig(args: string[], cwd = process.cwd()): Promise<HostConfig> {
  const { values } = parseArgs({ args, options: {
    'data-dir': { type: 'string', default: '.amp' },
    port: { type: 'string', default: '0' },
    'workspace-root': { type: 'string' },
  }, strict: true, allowPositionals: false })
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535 || !/^\d+$/.test(values.port ?? '')) {
    throw new Error('Port must be an integer between 0 and 65535')
  }
  if (!values['data-dir']?.trim()) throw new Error('Data directory must not be empty')
  const dataDir = resolve(cwd, values['data-dir'])
  await mkdir(dataDir, { recursive: true })
  const token = process.env.AMP_HOST_TOKEN
  const workspaceRoot = values['workspace-root']?.trim() ? resolve(cwd, values['workspace-root']) : undefined
  return { dataDir, port, ...(token ? { token } : {}), ...(workspaceRoot ? { workspaceRoot } : {}) }
}
