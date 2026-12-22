import type { CatalogTool, ToolCatalog } from '../tools/catalog.js'
import { spawnSync } from 'node:child_process'
import type { DatabaseSync } from 'node:sqlite'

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

export function enableTaskPackages(db: DatabaseSync, domains: DomainCatalog, tools: ToolCatalog, workspace: string, taskId: string, names: string[], currentPermissions: () => ReadonlySet<string>, environment: string): void {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)) throw new Error('TASK_NOT_FOUND')
  const visible = new Set(tools.listVisible(currentPermissions(), environment).map(tool => tool.id))
  for (const name of names) {
    const manifest = domains.resolve(name)
    if (!manifest) throw new Error('DOMAIN_NOT_FOUND')
    if (!domains.inspectEnvironment(name).available) throw new Error(`DOMAIN_ENVIRONMENT_MISSING:${name}`)
    if (manifest.tools.some(id => !visible.has(id))) throw new Error(`DOMAIN_NOT_AUTHORIZED:${name}`)
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const name of names) db.prepare('INSERT OR IGNORE INTO task_domains (task_id, domain_name) VALUES (?, ?)').run(taskId, name)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

export function listTaskTools(db: DatabaseSync, domains: DomainCatalog, tools: ToolCatalog, workspace: string, taskId: string, currentPermissions: () => ReadonlySet<string>, environment: string): CatalogTool[] {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(taskId, workspace)) throw new Error('TASK_NOT_FOUND')
  const enabled = db.prepare('SELECT domain_name FROM task_domains WHERE task_id = ? ORDER BY rowid').all(taskId)
  const visible = new Map(tools.listVisible(currentPermissions(), environment).map(tool => [tool.id, tool]))
  const ids = new Set<string>()
  for (const row of enabled) {
    const manifest = domains.resolve(String(row.domain_name))
    if (!manifest || !domains.inspectEnvironment(manifest.name).available) continue
    for (const id of manifest.tools) ids.add(id)
  }
  return [...ids].map(id => visible.get(id)).filter((tool): tool is CatalogTool => tool !== undefined)
}

export async function executeTaskTool(db: DatabaseSync, domains: DomainCatalog, tools: ToolCatalog, workspace: string, taskId: string, toolId: string, input: Record<string, unknown>, currentPermissions: () => ReadonlySet<string>, environment: string): Promise<unknown> {
  if (!listTaskTools(db, domains, tools, workspace, taskId, currentPermissions, environment).some(tool => tool.id === toolId)) throw new Error('TASK_TOOL_FORBIDDEN')
  return await tools.execute(toolId, input, currentPermissions, environment)
}
