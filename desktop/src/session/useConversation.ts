import {applyDeltas} from '../../shared/conversation-feed'
import { useEffect, useState } from 'react'
import type { ConversationResult } from '../../../contracts/conversation'

export type Snapshot = Extract<ConversationResult,{kind:'snapshot'}>

// Each mount owns one outstanding read. A later generation can never receive its result.
export function useConversation(workspace:string,id:string,revision=0) {
  const [snapshot,setSnapshot] = useState<Snapshot>()
  const [refreshing,setRefreshing]=useState(false)
  const [epoch,setEpoch] = useState(0)
  const [error,setError] = useState('')
  useEffect(()=>{
    let active = true
    let timer:number|undefined
    let latest:Snapshot|undefined
    let reading=false,dirty=false
    let delay=1000
    async function refresh() {
      if(!active) return
      if(reading) {dirty=true;return}
      reading=true
      window.clearTimeout(timer)
      try {
        if(latest) {
          let after=latest.cursor
          for(let i=0;i<4;i++) {
            const page=await window.amp.conversation(workspace,{version:1,command:'conversation.events',conversationId:id,after,limit:100})
            if(!active) return
            if(page.kind!=='events'||page.events.length===0) break
            const merged:Snapshot|null=applyDeltas(latest,page)
            if(!merged||merged.cursor<=after) break
            latest=merged
            if(!page.hasMore) {setSnapshot(merged);return}
            after=page.cursor
          }
        }
        const next = await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:100})
        if (!active || next.kind!=='snapshot' || next.conversation.id!==id) return
        latest=next
        setError('')
        setRefreshing(false)
        setSnapshot(prev=>{
          if (!prev || prev.conversation.id!==id || prev.conversation.branchId!==next.conversation.branchId) return next
          if (prev.cursor>next.cursor) return next
          const final = new Map(prev.messages.filter(m=>m.state==='final' && m.role==='assistant').map(m=>[m.id,m]))
          const first=next.messages[0]?.seq ?? 0
          const preceding=prev.messages.filter(m=>m.seq<first)
          return {...next,messages:[...preceding,...next.messages.map(m=>final.get(m.id) ?? m)]}
        })
        delay=next.turns.some(t=>t.status==='running'||(t.status==='queued'&&!t.queue?.hold))?900:5000
      } catch {
        latest=undefined
        delay=1500
        if(active) {setRefreshing(false);setError('连接中断，正在重新读取对话。')}
      } finally {
        reading=false
        if(active) timer=window.setTimeout(()=>void refresh(),dirty?30:delay)
        dirty=false
      }
    }
    const unsubscribe=window.amp.onConversationChange(changed=>{if(changed===id) void refresh()})
    void refresh()
    return ()=>{active=false;unsubscribe();window.clearTimeout(timer)}
  },[workspace,id,epoch,revision])
  const reload = ()=>{setError('');setRefreshing(true);setEpoch(n=>n+1)}
  return {snapshot:snapshot?.conversation.id===id?snapshot:undefined,error,reload,refreshing}
}
