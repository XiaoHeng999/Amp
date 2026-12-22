import { createHash } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { resolveWorkspaceTarget } from '../tools/file-tools.js'

export function validPath(value:unknown):value is string {
  return typeof value==='string' && value.length>0 && value.length<=400 &&
    value.split('/').every(p=>p && !/^[. ]|[. ]$|[\\:*?"<>|\p{Cc}]/u.test(p) &&
      !/^(node_modules|con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p) && !/\.(pem|pfx|key|p12)$/i.test(p))
}

export function projectPath(workspace:string,path:string) {
  if (!validPath(path) || realpathSync(workspace)!==workspace) throw new Error('INVALID_TARGET')
  let file=workspace
  for (const part of path.split('/')) {
    file=join(file,part)
    const stat=lstatSync(file,{throwIfNoEntry:false})
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink>1)) throw new Error('INVALID_TARGET')
  }
  return resolveWorkspaceTarget(workspace,path)
}

export async function browse(workspace:string,folder:string) {
  const dir=folder ? projectPath(workspace,folder) : realpathSync(workspace)
  const items=(await readdir(dir,{withFileTypes:true})).filter(e=>validPath(e.name) && (e.isDirectory() || e.isFile()))
  items.sort((a,b)=>Number(b.isDirectory())-Number(a.isDirectory()) || a.name.localeCompare(b.name))
  return items.slice(0,500).map(e=>({name:e.name,directory:e.isDirectory()}))
}

export async function readSource(workspace:string,path:string,mode?:'inspect') {
  const {text,digest,bytes}=await readSourceBytes(workspace,path,mode)
  return {text,digest,bytes}
}

// Keep the verified bytes for patching. TextDecoder may consume a UTF-8 BOM.
export async function readSourceBytes(workspace:string,path:string,mode?:'inspect') {
  const limit=mode==='inspect'?512*1024:32768
  const file=projectPath(workspace,path)
  const stat=lstatSync(file)
  if (!stat.isFile() || stat.size>limit) throw new Error('INVALID_SOURCE')
  const handle=await open(file,'r')
  try {
    const current=await handle.stat()
    if (!current.isFile() || current.dev!==stat.dev || current.ino!==stat.ino || current.size>limit) throw new Error('INVALID_SOURCE')
    const buffer=Buffer.alloc(current.size+1)
    let size=0
    while (size<buffer.length) {
      const {bytesRead}=await handle.read(buffer,size,buffer.length-size,null)
      if (!bytesRead) break
      size+=bytesRead
    }
    // A parent or the file itself may have been replaced while the handle was open.
    const final = lstatSync(projectPath(workspace, path))
    if (final.dev !== current.dev || final.ino !== current.ino) throw new Error('INVALID_SOURCE')
    const data=buffer.subarray(0,size)
    if (size!==current.size || data.includes(0)) throw new Error('INVALID_SOURCE')
    return {data,text:new TextDecoder('utf-8',{fatal:true}).decode(data),digest:createHash('sha256').update(data).digest('hex'),bytes:size}
  } finally {await handle.close()}
}

export async function collectSources(db:DatabaseSync,workspace:string,turnId:string) {
  const rows=db.prepare('SELECT path FROM turn_inputs WHERE turn_id=? ORDER BY rowid').all(turnId)
  const active=db.prepare("SELECT 1 FROM turns WHERE id=? AND status='running'")
  const sources=[]
  for(const row of rows) {
    if (!active.get(turnId)) throw new Error('STOPPED')
    const path=String(row.path)
    const start=performance.now()
    const {text,digest,bytes}=await readSource(workspace,path)
    db.prepare('UPDATE turn_inputs SET digest=?,bytes=?,elapsed_ms=? WHERE turn_id=? AND path=?')
      .run(digest,bytes,Math.round(performance.now()-start),turnId,path)
    sources.push({path,text})
  }
  if (!active.get(turnId)) throw new Error('STOPPED')
  return sources
}

export function evidence(db:DatabaseSync,turnId:string) {
  return db.prepare('SELECT * FROM turn_inputs WHERE turn_id=? ORDER BY rowid').all(turnId).map(r=>({
    path:String(r.path),digest:r.digest===null?'':String(r.digest),bytes:Number(r.bytes),elapsedMs:Number(r.elapsed_ms)
  }))
}
