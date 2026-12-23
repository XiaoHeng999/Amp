import {analyzeOutline} from '../domains/pcb/outline.js'
import {posix,dirname} from 'node:path'
import {workScope} from '../conversations/plans.js'
import {projectPath,validPath} from '../conversations/project.js'
import {readPcbProject} from '../domains/pcb/project.js'
import {inspectNetwork,inspectPcb,locateFootprint} from '../domains/pcb/inspection.js'
import type {ToolDispatcher} from './dispatcher.js'

export const pcbNames=['inspect_board','inspect_footprint','inspect_network'] as const
export type PcbName=typeof pcbNames[number]
const descriptions={
  inspect_board:'Read a .kicad_pcb and its same-stem .kicad_pro under an authorized directory. Returns project digest, layers, counts and dependencies. No DRC or ERC.',
  inspect_footprint:'Look up an exact reference such as J1, including lock, side, position and pad networks. Reuse inspect_board digest. Clarify duplicate references.',
  inspect_network:'Find all footprint pads on an exact named net. Reuse inspect_board digest. Net membership does not establish routing continuity.',
}

export function registerPcb(dispatcher:ToolDispatcher,name:PcbName) {
  const {workspace,db,taskId,runId,currentPermissions}=dispatcher.context
  const permission='workspace.read'
  const key=name==='inspect_network'?'network':'reference'
  const summary=name==='inspect_board'
  return dispatcher.register({
    id:'pcb.'+name,permission,environment:'local',description:descriptions[name],
    parameters:{
      type:'object',additionalProperties:false,required:summary?['path']:['path','digest',key],
      properties:{
        path:{type:'string',minLength:1,maxLength:400},
        digest:{type:'string',pattern:'^[a-f0-9]{64}$'},
        ...(summary?{}:{[key]:{type:'string',minLength:1,maxLength:512}}),
      },
    },
    execute(input,signal) {
      dispatcher.assertActive(signal)
      const {path,digest}=input
      if (!currentPermissions().has(permission)) throw new Error('TOOL_FORBIDDEN')
      const scope=workScope(db,taskId)
      if (!validPath(path) || !path.endsWith('.kicad_pcb') || !scope || scope.patchDraft ||
          !scope.readRoots.some(root=>path.startsWith(root+'/'))) throw new Error('OUTSIDE_PLAN')
      const project=readPcbProject(dirname(projectPath(workspace,path)),posix.basename(path,'.kicad_pcb'))
      if (digest!==undefined && digest!==project.digest) throw new Error('STALE_PCB_SNAPSHOT')
      const report=inspectPcb(project)
      const data=summary ? {
        outline:analyzeOutline(project.board).report,version:report.version,layers:report.layers,manifest:project.manifest,
        footprintCount:report.footprints.length,networkCount:report.networks.length,
        references:report.footprints.slice(0,100).map(fp=>fp.reference),
        networks:report.networks.slice(0,100),truncated:report.footprints.length>100 || report.networks.length>100,
      } : name==='inspect_footprint' ? locateFootprint(report,String(input.reference)) :
        inspectNetwork(report,String(input.network))
      const content=JSON.stringify({...data,path,digest:project.digest,boardDigest:report.boardDigest,
        drc:'not_run',erc:'not_run'})
      if (Buffer.byteLength(content)>32768) throw new Error('PCB_RESULT_TOO_LARGE')
      return Promise.resolve({content,details:{runId,path}})
    },
  })
}
