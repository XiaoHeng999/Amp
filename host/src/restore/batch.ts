import {reconcile} from './recovery.js'
import {assertBranchCommand} from '../conversations/branches.js'
import {randomUUID} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'
import {transaction} from '../conversations/store.js'
import {bind,executeItem,type Bound} from './execute.js'
import {chains,reverseDiff} from './preview.js'

function reasonCode(error:unknown) {
  return error instanceof Error && /^[A-Z][A-Z_]{1,40}$/.test(error.message)?error.message:'UNAVAILABLE'
}

interface Ticket {branchId?:string;workspace:string;actor:string;expires:number;allowed:Map<string,Bound>}
const tickets=new WeakMap<DatabaseSync,Map<string,Ticket>>()

export function preview(db:DatabaseSync,workspace:string,actor:string,taskId:string,branchId?:string) {
  if(branchId) assertBranchCommand(db,workspace,{branchId,taskId})
  const id=randomUUID(),expires=Date.now()+300000
  const allowed=new Map<string,Bound>()
  const cache=tickets.get(db)??new Map<string,Ticket>()
  tickets.set(db,cache)
  for(const [key,t] of cache) if(t.expires<=Date.now()) cache.delete(key)
  const groups=chains(db,workspace)
  const turns=new Set(groups.filter(g=>g.latest.task_id===taskId&&g.latest.source_turn).map(g=>g.latest.source_turn))
  const items=groups.filter(g=>g.latest.task_id===taskId||turns.has(g.latest.source_turn)).map(group=>{
    const row=group.latest
    const source=String(row.action_id)
    let reason='',diff='',before:number|null=null,after:number|null=null
    try {
      const result=reverseDiff(db,group)
      diff=result.diff;before=result.before;after=result.after
      const selection=bind(db,workspace,actor,group)
      allowed.set(source,selection)
    } catch(error) {reason=reasonCode(error)}
    return {source,taskId:String(row.task_id),turn:String(row.source_turn??''),restoredFrom:String(row.restored_from??''),target:String(row.target),steps:group.steps,from:String(row.proposed_id),to:String(group.earliest.original_id),
      version:Number(row.artifact_version),diff,before,after,reason}
  })
  cache.set(id,{workspace,actor,expires,allowed,...(branchId?{branchId}:{})})
  const effects:string[]=[]
  for(const task of new Set(items.map(item=>item.taskId))) {
    const sent=db.prepare("SELECT count(*) n FROM channel_notifications WHERE task_id=? AND status='delivered'").get(task)
    if(Number(sent?.n)) effects.push('已发送通知 '+String(sent?.n)+' 条')
    const calls=db.prepare("SELECT count(*) n FROM task_events WHERE task_id=? AND kind='model.requested'").get(task)
    if(Number(calls?.n)) effects.push('已发出的模型请求 '+String(calls?.n)+' 次')
  }
  return {id,expires,items,effects}
}

export function results(db:DatabaseSync,workspace:string,actor:string,id:string) {
  return db.prepare(`SELECT i.source,i.status FROM restore_items i JOIN restore_batches b ON b.id=i.batch
    WHERE b.workspace=? AND b.actor=? AND b.id=? ORDER BY i.rowid`).all(workspace,actor,id)
    .map(r=>({source:String(r.source),status:String(r.status)}))
}

export function applyRestore(db:DatabaseSync,workspace:string,actor:string,id:string,selected:string[],deletions:string[]=[],
  fault?:(stage:'intent'|'written')=>void) {
  const selection=JSON.stringify([selected,deletions])
  const previous=db.prepare('SELECT * FROM restore_batches WHERE id=?').get(id)
  if(previous) {
    if(previous.selection!==selection||previous.workspace!==workspace||previous.actor!==actor) throw new Error('REQUEST_CONFLICT')
    return results(db,workspace,actor,id)
  }
  const ticket=tickets.get(db)?.get(id)
  if(!ticket||ticket.workspace!==workspace||ticket.actor!==actor||ticket.expires<=Date.now()||!selected.length||
    new Set(selected).size!==selected.length||deletions.some(d=>!selected.includes(d))) throw new Error('REQUEST_CONFLICT')
  const items=selected.map(source=>{
    const entry=ticket.allowed.get(source)
    if(!entry||entry.delete!==deletions.includes(source)) throw new Error('REQUEST_CONFLICT')
    return entry
  })
  transaction(db,()=>{
    db.prepare('INSERT INTO restore_batches VALUES(?,?,?,?,?)').run(id,workspace,actor,selection,ticket.expires)
    for(const source of selected) db.prepare("INSERT INTO restore_items(batch,source,status) VALUES(?,?,'pending')").run(id,source)
  })
  tickets.get(db)?.delete(id)
  const changes=new Map<string,number>()
  for(const entry of items) {
    try {
      if(ticket.branchId) assertBranchCommand(db,workspace,{branchId:ticket.branchId,taskId:entry.taskId})
      const n=changes.get(entry.taskId)??0
      executeItem(db,workspace,actor,id,{...entry,version:entry.version+n},fault)
      changes.set(entry.taskId,n+1)
    }
    catch(error) {
      if(fault) throw error
      reconcile(db,id,entry.source)
      db.prepare("UPDATE restore_items SET status=? WHERE batch=? AND source=? AND status='pending'")
        .run(reasonCode(error),id,entry.source)
    }
  }
  return results(db,workspace,actor,id)
}
