import type { McpAccess } from './adapters/mcp-access.js'
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'

export interface ModelCapabilities { inputs: ('text' | 'image')[]; tools: boolean }
export interface ModelConfig { provider: 'openai' | 'anthropic' | 'deepseek'; model: string; credentialRef: string; maxTurns: number; capabilities?: ModelCapabilities }
export interface HostConfig { mcp?: McpAccess; dataDir: string; port: number; token?: string; workspaceRoot?: string; workspaces?: Map<string,string>; model?: ModelConfig; models?: ModelConfig[] }

export function resolveModelCredential(config: ModelConfig, environment: NodeJS.ProcessEnv = process.env): string {
  const expected = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY' }[config.provider]
  if (config.credentialRef !== expected) throw new Error('INVALID_CREDENTIAL_REF')
  const credential = environment[config.credentialRef]
  if (!credential?.trim()) throw new Error(`MISSING_CREDENTIAL_REF:${config.credentialRef}`)
  return credential
}

export async function prepareConfig(args: string[], cwd = process.cwd()): Promise<HostConfig> {
  const { values } = parseArgs({ args, options: {
    'data-dir': { type: 'string', default: '.amp' },
    port: { type: 'string', default: '0' },
    'desktop-workspaces': { type: 'boolean' },
    'workspace-root': { type: 'string' },
    'model-provider': { type: 'string' },
    'model-id': { type: 'string' },
    'credential-ref': { type: 'string' },
    'model-max-turns': { type: 'string', default: '4' },
    'model-secondary-provider': { type: 'string' },
    'model-secondary-id': { type: 'string' },
    'model-secondary-credential-ref': { type: 'string' },
    'model-secondary-inputs': { type: 'string' },
    'model-secondary-tools': { type: 'string' },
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
    if ((provider !== 'openai' && provider !== 'anthropic' && provider !== 'deepseek') || !id?.trim() || !credentialRef?.trim() || !Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 100) throw new Error('INVALID_MODEL_CONFIG')
    model = { provider, model: id, credentialRef, maxTurns }
    resolveModelCredential(model)
  }
  const secondaryFields = [values['model-secondary-provider'], values['model-secondary-id'], values['model-secondary-credential-ref'], values['model-secondary-inputs'], values['model-secondary-tools']]
  let secondary: ModelConfig | undefined
  if (secondaryFields.some(value => value !== undefined)) {
    const provider = values['model-secondary-provider']
    const id = values['model-secondary-id']
    const credentialRef = values['model-secondary-credential-ref']
    const inputs = values['model-secondary-inputs']?.split(',')
    const tools = values['model-secondary-tools']
    if ((provider !== 'openai' && provider !== 'anthropic' && provider !== 'deepseek') || !id?.trim() || !credentialRef?.trim() || !inputs?.length || inputs[0] !== 'text' || inputs.some(input => input !== 'text' && input !== 'image') || (tools !== 'true' && tools !== 'false')) throw new Error('INVALID_MODEL_CONFIG')
    secondary = { provider, model: id, credentialRef, maxTurns: 4, capabilities: { inputs: inputs as ('text' | 'image')[], tools: tools === 'true' } }
    resolveModelCredential(secondary)
  }
  const desktop = values['desktop-workspaces']
  if (desktop && (!token || workspaceRoot || !process.send)) throw new Error('INVALID_DESKTOP_CONFIG')
  return { dataDir, port, ...(desktop ? { workspaces: new Map<string,string>() } : {}), ...(token ? { token } : {}), ...(workspaceRoot ? { workspaceRoot } : {}), ...(model ? { model } : {}), ...(secondary ? { models: [secondary] } : {}) }
}
