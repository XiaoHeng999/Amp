export interface CatalogTool {
  id: string
  parameters: Record<string, 'string' | 'number' | 'boolean'>
  execute: (input: Record<string, unknown>) => Promise<unknown>
  permission?: string
  environment?: string
}

export class ToolCatalog {
  private readonly tools = new Map<string, CatalogTool>()

  register(tool: CatalogTool): void {
    if (!/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/.test(tool.id)) throw new Error('INVALID_TOOL_ID')
    if (this.tools.has(tool.id)) throw new Error('DUPLICATE_TOOL_ID')
    this.tools.set(tool.id, tool)
  }

  resolve(id: string): CatalogTool | null { return this.tools.get(id) ?? null }

  removeByPrefix(prefix: string): void {
    for (const id of this.tools.keys()) if (id.startsWith(prefix)) this.tools.delete(id)
  }

  listVisible(permissions: ReadonlySet<string>, environment: string): CatalogTool[] {
    return [...this.tools.values()].filter(tool => (!tool.permission || permissions.has(tool.permission)) && (!tool.environment || tool.environment === environment))
  }

  async execute(id: string, input: Record<string, unknown>, currentPermissions: () => ReadonlySet<string>, environment: string): Promise<unknown> {
    const tool = this.assertExecutable(id, input, currentPermissions, environment)
    return await tool.execute(input)
  }

  assertExecutable(id: string, input: Record<string, unknown>, currentPermissions: () => ReadonlySet<string>, environment: string): CatalogTool {
    const tool = this.resolve(id)
    if (!tool) throw new Error('TOOL_NOT_FOUND')
    if ((tool.permission && !currentPermissions().has(tool.permission)) || (tool.environment && tool.environment !== environment)) throw new Error('TOOL_FORBIDDEN')
    if (Object.keys(input).some(key => !(key in tool.parameters)) || Object.entries(tool.parameters).some(([key, type]) => typeof input[key] !== type)) throw new Error('INVALID_TOOL_ARGUMENT')
    return tool
  }
}
