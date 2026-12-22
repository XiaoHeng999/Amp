import type {DatabaseSync} from 'node:sqlite'
import {projectPath,readSourceBytes} from '../../conversations/project.js'
import {replaceUnique} from '../../tools/patch-edit.js'
import {createCodingChangeSet} from './coding-change-sets.js'

interface Edit {target:string; baseDigest:string; oldText:string; newText:string}
interface PatchPolicy {
  targets:readonly string[]
  check:(files:ReadonlyMap<string,string>)=>boolean
}

// Only the Host supplies the exact target set and the joint, synchronous data rule.
// No filesystem write or approval is performed here.
export async function createCheckedPatchSet(db:DatabaseSync,workspace:string,runId:string,
  policy:PatchPolicy,edits:readonly Edit[]) {
  const targets=[...policy.targets]
  const changes=new Map(edits.map(edit=>[edit.target,{...edit}]))
  if (targets.length<2 || targets.length!==edits.length || changes.size!==targets.length ||
      new Set(targets.map(t=>t.toLowerCase())).size!==targets.length || !targets.every(t=>changes.has(t))) {
    throw new Error('INVALID_PATCH_TARGETS')
  }
  const files=[]
  for(const target of targets) {
    const edit=changes.get(target)
    if(!edit) throw new Error('INVALID_PATCH_TARGETS')
    const {data,digest}=await readSourceBytes(workspace,target)
    if(edit.baseDigest!==digest) throw new Error('STALE_PATCH_BASE')
    files.push({target,expectedOriginal:data,proposed:replaceUnique(data,edit.oldText,edit.newText)})
  }
  // Pass immutable strings, never the buffers that will actually be stored.
  const texts=new Map(files.map(file=>[file.target,file.proposed.toString('utf8')]))
  if(policy.check(texts)!==true) throw new Error('JOINT_CHECK_FAILED')
  for(const target of targets) projectPath(workspace,target)
  // The transaction rechecks every original before committing any proposal.
  return createCodingChangeSet(db,workspace,runId,files)
}
