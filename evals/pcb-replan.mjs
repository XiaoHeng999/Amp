import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {inspectPcb} from '../host/dist/src/domains/pcb/inspection.js'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {MoveViolation} from '../host/dist/src/domains/pcb/move.js'
import {moveGroup} from './pcb-group.mjs'

// Only known domain failures can consume a proposal. Engine errors abort the run.
function feedback(error) {
  if (error instanceof MoveViolation) {
    const added=error.delta.added.map(({rule,severity})=>({rule,severity}))
    if (added.some(v=>v.rule==='clearance')) return {reason:'clearance',added}
  }
  if (['OUTSIDE_BOARD','FOOTPRINT_COLLISION'].includes(error.message)) return {reason:error.message}
  throw error
}

export async function replan(root,out,task) {
  if (existsSync(out)) throw Error('OUTPUT_EXISTS')
  if (!task.alternatives.length) throw Error('NO_ALTERNATIVES')
  function read() {
    const project=readPcbProject(resolve(root),'demo')
    if (project.digest!==task.sourceDigest) throw Error('PCB_CHANGED')
    return project
  }
  const parts=inspectPcb(read()).footprints
  const targets=task.networks.map(network=>({network,matches:parts.filter(p=>p.pads.some(pad=>pad.net===network))
    .map(({reference,locked})=>({reference,locked}))}))
  const attempts=[]
  for (const {matches} of targets) {
    const reason=!matches.length?'missing':matches.length>1?'ambiguous':matches[0].locked?'locked':null
    if (reason) return {status:'refused',reason,targets,attempts}
  }
  const refs=targets.map(t=>t.matches[0].reference)
  for (const {dxMm,dyMm} of task.alternatives) {
    const proposal={dxMm,dyMm}
    try {
      const {steps,artifactDigest}=await moveGroup(root,out,{...task,...proposal},refs)
      attempts.push({proposal,reason:'passed',steps})
      return {status:'passed',targets,attempts,artifactDigest}
    } catch (error) {
      const evidence=feedback(error)
      read()
      if (existsSync(out)) throw Error('PARTIAL_OUTPUT')
      attempts.push({proposal,...evidence})
    }
  }
  return {status:'refused',reason:'exhausted',targets,attempts}
}
