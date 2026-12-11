import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

export interface ModelConfig { provider: 'openai' | 'anthropic'; model: string; credentialRef: string; maxTurns: number }
export interface HostConfig { dataDir: string; port: number; token?: string; workspaceRoot?: string; model?: ModelConfig }

export function resolveModelCredential(config: ModelConfig, environment: NodeJS.ProcessEnv = process.env): string {
  const expected = config.provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'
  if (config.credentialRef !== expected) throw new Error('INVALID_CREDENTIAL_REF')
  const credential = environment[config.credentialRef]
  if (!credential?.trim()) throw new Error(`MISSING_CREDENTIAL_REF:${config.credentialRef}`)
  return credential
}

export async function prepareConfig(args: string[], cwd = process.cwd()): Promise<HostConfig> {
  const { values } = parseArgs({ args, options: {
    'data-dir': { type: 'string', default: '.amp' },
    port: { type: 'string', default: '0' },
    'workspace-root': { type: 'string' },
    'model-provider': { type: 'string' },
    'model-id': { type: 'string' },
    'credential-ref': { type: 'string' },
    'model-max-turns': { type: 'string', default: '4' },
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
  const modelFields = [values['model-provider'], values['model-id'], values['credential-ref']]
  let model: ModelConfig | undefined
  if (modelFields.some(Boolean)) {
    const provider = values['model-provider']
    const id = values['model-id']
    const credentialRef = values['credential-ref']
    const maxTurns = Number(values['model-max-turns'])
    if ((provider !== 'openai' && provider !== 'anthropic') || !id?.trim() || !credentialRef?.trim() || !Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 100) throw new Error('INVALID_MODEL_CONFIG')
    model = { provider, model: id, credentialRef, maxTurns }
    resolveModelCredential(model)
  }
  return { dataDir, port, ...(token ? { token } : {}), ...(workspaceRoot ? { workspaceRoot } : {}), ...(model ? { model } : {}) }
}
