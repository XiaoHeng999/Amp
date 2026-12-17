import {createHash} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import {checkpoints} from '../storage/checkpoints.js'
import {getSnapshot} from '../storage/snapshots.js'
import {previewAction} from '../tools/actions.js'

export function digest(bytes:Buffer|null) {
  return bytes===null?createHash('sha256').update('missing').digest('hex'):
    createHash('sha256').update('bytes\0').update(bytes).digest('hex')
}
export function verified(db:DatabaseSync,id:string) {
  const value=getSnapshot(db,id)
  if(!value || digest(value.bytes)!==id) throw new Error('MISSING_SNAPSHOT')
  return value
}

type Row=ReturnType<typeof checkpoints>[number]
export interface Chain {latest:Row;earliest:Row;steps:number;current:boolean}

export function chains(db:DatabaseSync,workspace:string) {
  const groups:Chain[]=[]
  const last=new Map<string,Chain>()
  for(const item of checkpoints(db,workspace)) {
    const path=String(item.resolved_path)
    const previous=last.get(path)
    if(previous && !item.restored_from && !previous.latest.restored_from && item.source_turn &&
      item.source_turn===previous.latest.source_turn && item.approver===previous.latest.approver &&
      item.proposed_id===previous.earliest.original_id) {
      previous.earliest=item
      previous.steps++
    } else {
      const group={latest:item,earliest:item,steps:1,current:!previous}
      groups.push(group)
      last.set(path,group)
    }
  }
  return groups
}

export function reverseDiff(db:DatabaseSync,chain:Chain) {
  const original=verified(db,String(chain.latest.proposed_id))
  const proposed=verified(db,String(chain.earliest.original_id))
  const target=String(chain.latest.target)
  const binary=[original,proposed].some(s=>s.bytes && (s.bytes.includes(0)||!Buffer.from(s.bytes.toString()).equals(s.bytes)))
  const large=[original,proposed].some(s=>(s.bytes?.length??0)>65536)
  const diff=binary?'二进制文件，请核对摘要和大小':large?'大文件，请核对摘要和大小':
    previewAction({original,proposed,target}).replace(/^\+\+\+ b\/.*$/m,line=>proposed.kind==='missing'?'+++ /dev/null':line)
  return {diff,before:original.bytes?.length??null,after:proposed.bytes?.length??null}
}
