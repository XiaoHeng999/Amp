import { useEffect,useState } from 'react'
import type { WorkItem } from '../../../contracts/conversation'

export function useWork(workspace:string,id:string,branch?:string) {
  const [data,setData]=useState<{id:string;items:WorkItem[]}>()
  const [epoch,tick]=useState(0)
  const [error,setError]=useState(false)
  useEffect(()=>{
    if (!id) return
    let active=true
    let timer:number|undefined
    const poll=async()=>{
      try {
        const result=await window.amp.conversation(workspace,{version:1,command:'conversation.work',conversationId:id})
        if (!active || result.kind!=='work') return
        setData({id,items:result.items})
        setError(false)
        if (result.items.length) timer=window.setTimeout(()=>void poll(),1500)
      } catch {if(active) setError(true)}
    }
    void poll()
    return ()=>{active=false;window.clearTimeout(timer)}
  },[id,workspace,epoch,branch])
  return {items:data?.id===id?data.items.filter(item=>item.branchId===branch):[],refresh:()=>tick(e=>e+1),error}
}
