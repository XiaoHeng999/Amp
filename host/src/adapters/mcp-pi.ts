import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { ToolDispatcher } from '../tools/dispatcher.js'
import { invokeMcpTool } from './mcp.js'
import { taskMcpTools } from './mcp-access.js'

export function adaptMcpTools(dispatcher: ToolDispatcher, approver: string) {
  const {db,workspace,taskId,runId}=dispatcher.context
  return taskMcpTools(db,workspace,taskId).filter(remote=>remote.mode==='read').map(remote=>{
    const {id,name,description,parameters,visible}=remote
    // The local adapter validates Host-built primitive schemas. The MCP gateway
    // owns remote authorization and execution, including approval semantics.
    const tool=dispatcher.register({
      id,description,parameters,environment:'local',
      async execute(input,signal) {
        const result=await invokeMcpTool(db,remote.catalog,workspace,taskId,runId,id,input,approver,remote.permissions)
        dispatcher.assertActive(signal)
        if (!visible()) throw new Error('TOOL_NOT_OFFERED')
        return JSON.stringify(result)
      },
    })
    const adapter:AgentTool={
      name,label:id,description,parameters:tool.parameters,executionMode:'sequential',replay:'never',
      async execute(callId,input,signal) {
        const text=await tool.dispatch(callId,input,signal)
        return {content:[{type:'text',text}],details:{runId}}
      },
    }
    return {id,name,adapter,visible}
  })
}
