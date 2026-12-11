import type { ToolCatalog } from '../tools/catalog.js'
import { spawnSync } from 'node:child_process'

export interface DomainManifest {
  name: string
  tools: string[]
  previewers: string[]
  validators: string[]
  skills: string[]
  requires: string[]
}

export class DomainCatalog {
  private readonly manifests = new Map<string, DomainManifest>()
  constructor(private readonly tools: ToolCatalog) {}

  register(manifest: DomainManifest): void {
    if (!/^[a-z][a-z0-9-]*$/.test(manifest.name)) throw new Error('INVALID_DOMAIN_NAME')
    if (this.manifests.has(manifest.name)) throw new Error('DUPLICATE_DOMAIN_NAME')
    if (manifest.tools.some(id => !this.tools.resolve(id))) throw new Error('DOMAIN_TOOL_NOT_FOUND')
    this.manifests.set(manifest.name, { ...manifest, tools: [...manifest.tools], previewers: [...manifest.previewers], validators: [...manifest.validators], skills: [...manifest.skills], requires: [...manifest.requires] })
  }

  resolve(name: string): DomainManifest | null { return this.manifests.get(name) ?? null }

  inspectEnvironment(name: string, probe: (software: string) => boolean = software => spawnSync(process.platform === 'win32' ? 'where' : 'which', [software], { stdio: 'ignore' }).status === 0): { available: boolean; missing: string[] } {
    const manifest = this.resolve(name)
    if (!manifest) throw new Error('DOMAIN_NOT_FOUND')
    const missing = manifest.requires.filter(software => !probe(software))
    return { available: missing.length === 0, missing }
  }
}
