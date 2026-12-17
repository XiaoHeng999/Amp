import {accessSync,constants,lstatSync,readFileSync,statfsSync} from 'node:fs'
import {dirname} from 'node:path'
import type {DatabaseSync} from 'node:sqlite'
import {identity} from '../storage/checkpoints.js'
import {projectPath} from '../conversations/project.js'
import {digest,verified,type Chain} from './preview.js'

export function currentFile(workspace:string,chain:Chain) {
  const row=chain.latest
  const path=projectPath(workspace,String(row.target))
  if(path!==row.resolved_path || identity(dirname(path),true)!==row.parent_identity) throw new Error('PATH_CHANGED')
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat) return {path,id:digest(null),file:null}
  if(!stat.isFile()||stat.nlink!==1||stat.size>16*1024*1024) throw new Error('UNSUPPORTED_FILE')
  const file=identity(path)
  const id=digest(readFileSync(path))
  if(identity(path)!==file) throw new Error('FILE_CHANGED')
  return {path,id,file}
}

export function guard(db:DatabaseSync,workspace:string,actor:string,chain:Chain,owner?:string) {
  const row=chain.latest
  if(row.approver!==actor || !actor) throw new Error('FORBIDDEN_APPROVER')
  if(!chain.current) throw new Error('NEWER_VERSION')
  if(row.status!=='completed') throw new Error('TASK_NOT_READY')
  const before=verified(db,String(row.proposed_id))
  const after=verified(db,String(chain.earliest.original_id))
  if(before.id===after.id) throw new Error('NO_CHANGE')
  if(!row.parent_identity || (before.kind==='bytes'&&!row.identity)) throw new Error('NO_IDENTITY')
  const {path,id,file}=currentFile(workspace,chain)
  if(id!==before.id||row.identity!==file) throw new Error('FILE_CHANGED')
  const lock=db.prepare('SELECT action_id FROM target_locks WHERE resolved_path=?').get(path)
  if(lock && lock.action_id!==owner) throw new Error('TARGET_BUSY')
  accessSync(dirname(path),constants.W_OK)
  if(file) accessSync(path,constants.W_OK)
  const size=after.bytes?.length??0
  if(size>16*1024*1024) throw new Error('UNSUPPORTED_FILE')
  const fs=statfsSync(dirname(path))
  if(fs.bavail*fs.bsize<size) throw new Error('NO_SPACE')
  return {path,before,after}
}
