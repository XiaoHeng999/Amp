import type { DatabaseSync } from 'node:sqlite'
import { ToolCatalog } from '../../tools/catalog.js'
import { DomainCatalog, enableTaskPackages, executeTaskTool, listTaskTools } from '../domain-packages.js'
import { latestReportSummary } from './report-summary.js'

import { reportTool } from '../../tools/selection.js'

// Host identities are captured here, never taken from tool arguments.
export function codingTools(db: DatabaseSync, workspace: string, taskId: string,
  currentPermissions: () => ReadonlySet<string>, environment = 'local') {
  const tools = new ToolCatalog()
  const domains = new DomainCatalog(tools)
  tools.register({
    ...reportTool, parameters: {},
    execute: () => Promise.resolve(latestReportSummary(db,workspace,taskId)),
  })
  domains.register({name:'coding',tools:[reportTool.id],previewers:[],validators:[],skills:[],requires:[]})
  const visible = () => listTaskTools(db,domains,tools,workspace,taskId,currentPermissions,environment).some(t=>t.id===reportTool.id)
  return {
    enable() { enableTaskPackages(db,domains,tools,workspace,taskId,['coding'],currentPermissions,environment) },
    visible,
    async read(input: Record<string,unknown>) {
      const result = await executeTaskTool(db,domains,tools,workspace,taskId,reportTool.id,input,currentPermissions,environment)
      if (!visible()) {
        throw new Error('TASK_TOOL_FORBIDDEN')
      }
      return result
    },
  }
}
