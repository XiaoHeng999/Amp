import { useLayoutEffect, useRef, useState } from 'react'
import { storage } from '../workspace/preferences'

// Reserve a separate draft lane for each live renderer. Chromium releases the lock on exit.
export function useDraftWindow() {
  const [slot,setSlot]=useState<number>()
  useLayoutEffect(()=>{
    let closed=false
    let release:()=>void=()=>{}
    const lifetime=new Promise<void>(resolve=>{release=resolve})
    async function acquire() {
      for(let index=0;!closed;index++) {
        const owned=await navigator.locks.request('amp.chat.window.'+index,{ifAvailable:true},async lock=>{
          if (!lock || closed) return false
          setSlot(index)
          await lifetime
          return true
        })
        if (owned) return
      }
    }
    void acquire().catch(()=>{if(!closed) setSlot(0)})
    return ()=>{closed=true;release()}
  },[])
  return slot
}

interface Draft {text:string;start:number;end:number;revision:number}
function read(key:string,legacy:string):Draft {
  try {
    const saved=JSON.parse(storage.getItem(key) ?? 'null') as Draft|null
    if (saved && typeof saved.text==='string') return saved
  } catch { /* The previous version persisted only plain text. */ }
  const text=storage.getItem(legacy) ?? ''
  return {text,start:text.length,end:text.length,revision:0}
}

export function useChatDraft(key:string,legacy:string) {
  const [initial]=useState(()=>read(key,legacy))
  const draft=useRef(initial)
  const [text,render]=useState(initial.text)
  const [volatile,warn]=useState(false)
  const timer=useRef<number>()
  const dirty=useRef(false)
  const flush=()=>{
    window.clearTimeout(timer.current)
    if (!dirty.current) return
    const value=JSON.stringify(draft.current)
    storage.setItem(key,value)
    dirty.current=false
    const failed=storage.temporary(key)
    warn(failed)
    if (!failed) storage.setItem(legacy,'')
  }
  function update(value:string,start=value.length,end=start) {
    draft.current={text:value,start,end,revision:draft.current.revision+1}
    dirty.current=true
    render(value)
    window.clearTimeout(timer.current)
    if (value) timer.current=window.setTimeout(flush,120)
    else flush()
  }
  useLayoutEffect(()=>{
    window.addEventListener('pagehide',flush)
    return ()=>{window.removeEventListener('pagehide',flush);flush()}
  },[key])
  function select(value:string,start:number,end:number) {
    if (value===draft.current.text) update(value,start,end)
  }
  return {text,update,initial,volatile,select}
}
