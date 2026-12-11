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

  listVisible(permissions: ReadonlySet<string>, environment: string): CatalogTool[] {
    return [...this.tools.values()].filter(tool => (!tool.permission || permissions.has(tool.permission)) && (!tool.environment || tool.environment === environment))
  }
}
