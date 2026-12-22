import { readSourceBytes } from '../conversations/project.js'
import type { ToolDispatcher } from './dispatcher.js'

// Only a successful target read in this dispatcher can supply the baseline.
const observations = new WeakMap<ToolDispatcher,{path:string;digest:string;complete:boolean}>()

export function hasPatchBase(dispatcher: ToolDispatcher) { return observations.has(dispatcher) }

export function hasCompletePatchBase(dispatcher: ToolDispatcher) { return observations.get(dispatcher)?.complete===true }

export function rememberPatchBase(dispatcher: ToolDispatcher,path: string,digest: string,complete=false) {
  observations.set(dispatcher,{path,digest,complete})
}

export async function verifyPatchBase(dispatcher: ToolDispatcher,path: string,expected: string,signal?: AbortSignal) {
  const {workspace}=dispatcher.context
  const observed=observations.get(dispatcher)
  const check=()=>{
    dispatcher.assertActive(signal)
    const permissions=dispatcher.context.currentPermissions()
    if (!permissions.has('workspace.read') || !permissions.has('workspace.propose')) throw new Error('TOOL_FORBIDDEN')
    if (!observed || observed.path!==path) throw new Error('PATCH_READ_REQUIRED')
    if (observed.digest!==expected || observations.get(dispatcher)!==observed) throw new Error('STALE_PATCH_BASE')
  }
  check()
  const source=await readSourceBytes(workspace,path).catch(()=>{
    if (observations.get(dispatcher)===observed) observations.delete(dispatcher)
    throw new Error('PATCH_SOURCE_UNAVAILABLE')
  })
  check()
  if (source.digest!==expected) {
    observations.delete(dispatcher)
    throw new Error('STALE_PATCH_BASE')
  }
  return source.data
}
