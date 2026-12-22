import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { ToolDispatcher } from '../tools/dispatcher.js'
import { invokeMcpTool } from './mcp.js'
import { taskMcpTools } from './mcp-access.js'

// Count the exact JSON projection used by the prompt benchmarks, including separators.
export function selectMcpDeclarations(tools: ReturnType<typeof taskMcpTools>, allowWrites: boolean) {
  const selected: typeof tools = []
  let remaining=4094
  for (const tool of tools) {
    if (!allowWrites && tool.mode==='write') continue
    const {name,description,parameters}=tool
    const size=Buffer.byteLength(JSON.stringify({name,description,parameters}))+(selected.length?1:0)
    if (size>remaining) continue
    selected.push(tool)
    remaining-=size
    if (selected.length===12) break
  }
  return selected
}

function modelResult(result: unknown) {
  let text: string
  try { text=JSON.stringify(result) } catch { throw new Error('INVALID_MCP_RESULT') }
  if (Buffer.byteLength(text)<=8192) return text
  // The preview is a JSON string, so bound its escaped form as well.
  const preview=Array.from(text.slice(0,4096)).slice(0,1300).join('')
  return JSON.stringify({truncated:true,preview})
}

export function adaptMcpTools(dispatcher: ToolDispatcher, approver: string, allowWrites: boolean) {
  const {db,workspace,taskId,runId}=dispatcher.context
  return selectMcpDeclarations(taskMcpTools(db,workspace,taskId),allowWrites).map(remote=>{
    const {id,name,description,parameters,visible}=remote
    // The local adapter validates Host-built primitive schemas. The MCP gateway
    // owns remote authorization and execution, including approval semantics.
    const tool=dispatcher.register({
      id,description,parameters,environment:'local',
      async execute(input,signal) {
        const result=await invokeMcpTool(db,remote.catalog,workspace,taskId,runId,id,input,approver,remote.permissions,signal)
        if (result.status==='completed') {
          dispatcher.assertActive(signal)
          if (!visible()) throw new Error('TOOL_NOT_OFFERED')
        }
        return {text:modelResult(result),pending:result.status==='pending'}
      },
    })
    const adapter:AgentTool={
      name,label:id,description,parameters:tool.parameters,executionMode:'sequential',replay:'never',
      async execute(callId,input,signal) {
        const {text,pending}=await tool.dispatch(callId,input,signal)
        return {content:[{type:'text',text}],details:{runId},...(pending?{terminate:true}:{})}
      },
    }
    return {id,name,adapter,visible}
  })
}
