import { useEffect, useRef, useState } from 'react'
import type { Submit } from '../../../contracts/conversation'
import { storage } from '../workspace/preferences'

export function useChatSend(workspace:string,key:string,onAccepted:()=>void) {
  const pendingKey=key+'.pending'
  const [pending,setPending] = useState<Submit|null>(()=>{
    try {return JSON.parse(storage.getItem(pendingKey) ?? 'null') as Submit|null}
    catch {return null}
  })
  const [checking,setChecking] = useState(false)
  const [unconfirmed,setUnconfirmed] = useState(false)
  const lock = useRef(false)
  const mounted = useRef(true)
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])

  function settle(request:Submit,accepted:boolean) {
    if (!mounted.current || storage.getItem(pendingKey)!==JSON.stringify(request)) return
    if (!accepted) {setUnconfirmed(true);return}
    storage.setItem(pendingKey,'')
    setPending(null)
    setUnconfirmed(false)
    onAccepted()
  }

  async function verify(request:Submit) {
    try {
      const result=await window.amp.conversation(workspace,{version:1,command:'conversation.receipt',requestId:request.requestId})
      settle(request,result.kind==='receipt' && result.receipt?.kind==='accepted')
    } catch {settle(request,false)}
  }
  useEffect(()=>{
    if (pending && !lock.current) void verify(pending)
  },[pending])

  async function submit(request:Submit) {
    if (lock.current) return
    lock.current=true
    setChecking(true)
    setPending(request)
    storage.setItem(pendingKey,JSON.stringify(request))
    try {
      const result=await window.amp.conversation(workspace,request)
      settle(request,result.kind==='accepted')
    } catch {await verify(request)}
    finally {lock.current=false;setChecking(false)}
  }
  function discard() {
    storage.setItem(pendingKey,'')
    setPending(null)
    setUnconfirmed(false)
  }
  return {pending,submit,checking,unconfirmed,discard}
}
