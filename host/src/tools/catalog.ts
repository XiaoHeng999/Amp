import { Ajv, type SchemaObject } from 'ajv'

type LegacyParameters = Record<string, 'string' | 'number' | 'boolean'>
interface ObjectSchema extends SchemaObject {
  type: 'object'
  properties: Record<string, SchemaObject>
  additionalProperties: false
}

interface Tool<Result = unknown> {
  description?: string
  id: string
  execute: (input: Record<string, unknown>, signal?: AbortSignal) => Promise<Result>
  permission?: string
  environment?: string
}

interface LegacyTool extends Tool { parameters: LegacyParameters }
export interface SchemaTool<Result = unknown> extends Tool<Result> { description: string; parameters: ObjectSchema }
export type CatalogTool = LegacyTool | SchemaTool

// Compile only Host-authored schemas. MCP definitions stay on the primitive registration path.
function freezeSchema(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const field of Object.values(value)) freezeSchema(field)
}

export function validToolId(id: string) {
  return /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/.test(id)
}

export class ToolCatalog {
  private readonly tools = new Map<string, { tool: CatalogTool; validate: (value: unknown) => boolean }>()
  private compiler?: Ajv

  register(tool: LegacyTool): void {
    const parameters = Object.freeze({ ...tool.parameters })
    const entries = Object.entries(parameters)
    if (entries.some(([, type]) => !['string', 'number', 'boolean'].includes(type))) throw new Error('INVALID_TOOL_SCHEMA')
    this.add({ ...tool, parameters }, input => {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) return false
      return Object.keys(input).length === entries.length && entries.every(([key, type]) => {
        const value: unknown = Reflect.get(input, key)
        return Object.hasOwn(input, key) && typeof value === type && (type !== 'number' || Number.isFinite(value))
      })
    })
  }

  registerSchema<Result>(tool: SchemaTool<Result>): SchemaTool<Result> {
    const parameters = structuredClone(tool.parameters)
    if (parameters.type !== 'object' || parameters.additionalProperties !== false || !parameters.properties ||
        !tool.description.trim() || parameters.$async) throw new Error('INVALID_TOOL_SCHEMA')
    this.compiler ??= new Ajv({ strict: true, ownProperties: true, addUsedSchema: false })
    let validate
    try { validate = this.compiler.compile(parameters) }
    catch (cause) { throw new Error('INVALID_TOOL_SCHEMA', { cause }) }
    freezeSchema(parameters)
    const registered = { ...tool, parameters }
    this.add(registered, input => validate(input) === true)
    return registered
  }

  private add(tool: CatalogTool, validate: (value: unknown) => boolean): void {
    if (!validToolId(tool.id)) throw new Error('INVALID_TOOL_ID')
    if (this.tools.has(tool.id)) throw new Error('DUPLICATE_TOOL_ID')
    this.tools.set(tool.id, { tool: Object.freeze(tool), validate })
  }

  resolve(id: string): CatalogTool | null { return this.tools.get(id)?.tool ?? null }

  removeByPrefix(prefix: string): void {
    for (const id of this.tools.keys()) if (id.startsWith(prefix)) this.tools.delete(id)
  }

  listVisible(permissions: ReadonlySet<string>, environment: string): CatalogTool[] {
    return [...this.tools.values()].map(entry => entry.tool).filter(tool => (!tool.permission || permissions.has(tool.permission)) && (!tool.environment || tool.environment === environment))
  }

  async execute(id: string, input: Record<string, unknown>, currentPermissions: () => ReadonlySet<string>, environment: string): Promise<unknown> {
    const tool = this.assertExecutable(id, input, currentPermissions, environment)
    return await tool.execute(input)
  }

  assertExecutable(id: string, input: Record<string, unknown>, currentPermissions: () => ReadonlySet<string>, environment: string): CatalogTool {
    const entry = this.tools.get(id)
    if (!entry) throw new Error('TOOL_NOT_FOUND')
    const { tool, validate } = entry
    if ((tool.permission && !currentPermissions().has(tool.permission)) || (tool.environment && tool.environment !== environment)) throw new Error('TOOL_FORBIDDEN')
    if (!validate(input)) throw new Error('INVALID_TOOL_ARGUMENT')
    return tool
  }
}
