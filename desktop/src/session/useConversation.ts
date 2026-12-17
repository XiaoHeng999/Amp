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
    async function refresh() {
      try {
        const next = await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before:null,limit:100})
        if (!active || next.kind!=='snapshot' || next.conversation.id!==id) return
        setRefreshing(false)
        setSnapshot(prev=>{
          if (!prev || prev.conversation.id!==id) return next
          if (prev.cursor>=next.cursor) return prev
          const final = new Map(prev.messages.filter(m=>m.state==='final' && m.role==='assistant').map(m=>[m.id,m]))
          const first=next.messages[0]?.seq ?? 0
          const preceding=prev.messages.filter(m=>m.seq<first)
          return {...next,messages:[...preceding,...next.messages.map(m=>final.get(m.id) ?? m)]}
        })
        if (next.turns.some(t=>t.status==='running'||t.status==='queued')) timer=window.setTimeout(()=>void refresh(),250)
      } catch {if(active) setError('读取失败，请重新加载。')}
    }
    void refresh()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[workspace,id,epoch,revision])
  const reload = ()=>{setError('');setRefreshing(true);setEpoch(n=>n+1)}
  return {snapshot:snapshot?.conversation.id===id?snapshot:undefined,error,reload,refreshing}
}
