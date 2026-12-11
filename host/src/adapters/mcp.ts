export interface McpToolDefinition { name: string; parameters: Record<string, 'string' | 'number' | 'boolean'>; write: boolean }
export interface McpServer {
  listTools: () => Promise<McpToolDefinition[]>
  callTool: (name: string, input: Record<string, unknown>) => Promise<unknown>
}
export interface McpConnection { id: string; server: McpServer }

export async function connectMcpServer(id: string, credentialRef: string, connector: (credential: string) => Promise<McpServer>, environment: Record<string, string | undefined>, log: (message: string) => void): Promise<McpConnection> {
  if (!/^[a-z][a-z0-9-]*$/.test(id) || !/^[A-Z][A-Z0-9_]*$/.test(credentialRef)) throw new Error('INVALID_MCP_CONFIG')
  const credential = environment[credentialRef]
  if (!credential) throw new Error('MISSING_MCP_CREDENTIAL')
  const server = await connector(credential)
  log(`MCP server ${id} connected`)
  return { id, server }
}
