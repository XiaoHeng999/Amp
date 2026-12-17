import type {Selection} from './History'
import { Evidence } from './ProjectScope'
import { Fragment } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Message,Turn } from '../../../contracts/conversation'
import type { Snapshot } from '../session/useConversation'
import { MessageRow } from './MessageList'

export interface Location {id:string;preview?:boolean;message?:string}
const positions = new Map<string,{message:string;offset:number}>()

export function ChatLog({workspace,id,snapshot,target,selected,review}:{selected:Selection|undefined;review:(value:Selection)=>void;workspace:string;id:string;snapshot:Snapshot|undefined;target:Location}) {
  const log=useRef<HTMLDivElement>(null)
  const [older,setOlder]=useState<Message[]>([])
  const [past,setPast]=useState<Turn[]>([])
  const [more,setMore]=useState(true)
  const [loading,setLoading]=useState(false)
  const [failed,setFailed]=useState(false)
  const [away,setAway]=useState(false)
  const [unread,setUnread]=useState(false)
  const follow=useRef(true)
  const cursor=useRef<number>()
  const anchor=useRef<{el:HTMLElement;y:number}>()
  const location=useRef<Location>()
  const jump=useRef<{message:string;offset:number}>()
  const key=JSON.stringify([workspace,id,snapshot?.conversation.branchId])
  const messages=snapshot?.messages
  const before=older[0]?.seq ?? messages?.[0]?.seq
  const canLoad=!!snapshot?.hasMore && more && before!==undefined
  async function load() {
    if (!canLoad || loading) return
    setLoading(true)
    setFailed(false)
    try {
      const result=await window.amp.conversation(workspace,{version:1,command:'conversation.snapshot',conversationId:id,before,limit:100})
      if (result.kind!=='snapshot'||result.conversation.branchId!==snapshot?.conversation.branchId) throw new Error()
      const el=log.current?.querySelector<HTMLElement>('article')
      if(el) anchor.current={el,y:el.getBoundingClientRect().top}
      setOlder(prev=>[...result.messages,...prev])
      setPast(prev=>[...result.turns,...prev])
      setMore(result.hasMore)
    } catch {setFailed(true)}
    finally {setLoading(false)}
  }
  function latest() {
    if (log.current) log.current.scrollTop=log.current.scrollHeight
    follow.current=true
    setAway(false)
    setUnread(false)
    positions.delete(key)
  }
  useLayoutEffect(()=>{
    const node=log.current
    if (!node || !snapshot) return
    if (location.current!==target) {
      location.current=target
      jump.current=target.message?{message:target.message,offset:0}:positions.get(key)
    }
    if (anchor.current) {
      node.scrollTop+=anchor.current.el.getBoundingClientRect().top-anchor.current.y
      anchor.current=undefined
    }
    if (jump.current) {
      const dest=jump.current
      const found=node.querySelector<HTMLElement>('[data-message="'+CSS.escape(dest.message)+'"]')
      if (found) {
        node.scrollTop+=found.getBoundingClientRect().top-node.getBoundingClientRect().top-dest.offset
        if (target.message) found.focus({preventScroll:true})
        if (target.preview && dest.message!==snapshot.conversation.headMessageId) {
          const message=[...older,...snapshot.messages].find(m=>m.id===dest.message)
          const turn=message&&[...past,...snapshot.turns].find(t=>t.id===message.turnId)
          if(message && turn) review({message,turn})
        }
        follow.current=false
        setAway(true)
        jump.current=undefined
      } else if (canLoad && !failed) {void load();return}
      else jump.current=undefined
    } else if (follow.current && (window.getSelection()?.isCollapsed || !node.contains(window.getSelection()?.anchorNode ?? null))) {
      latest()
    } else if (cursor.current!==snapshot.cursor && cursor.current!==undefined) setUnread(true)
    cursor.current=snapshot.cursor
  },[snapshot,older,target,failed])
  useEffect(()=>{
    const node=log.current
    if (!node) return
    const remember=()=>{
      if (follow.current) return
      const top=node.getBoundingClientRect().top
      const el=Array.from(node.querySelectorAll('article')).find(a=>a.getBoundingClientRect().bottom>top)
      if (el?.dataset.message) positions.set(key,{message:el.dataset.message,offset:el.getBoundingClientRect().top-top})
    }
    node.addEventListener('scroll',remember)
    return ()=>node.removeEventListener('scroll',remember)
  },[key])
  const turns=new Map([...past,...(snapshot?.turns ?? [])].map(t=>[t.id,t]))
  const previewing=useRef(false)
  useLayoutEffect(()=>{
    if(selected) {
      previewing.current=true
      follow.current=false
      log.current?.querySelector('[data-message="'+CSS.escape(selected.message.id)+'"]')?.scrollIntoView({block:'nearest'})
    } else if(previewing.current) {previewing.current=false;latest()}
  },[selected])
  const row=(m:Message)=>{
    if(selected && m.seq>selected.message.seq) return null
    const turn=turns.get(m.turnId)
    return <Fragment key={m.id}>
      {turn && m.role==='user' && <Evidence turn={turn}/>}
      {m.role==='user' && turn?.outcome==='WITHDRAWN'
        ? <small data-message={m.id}>已撤回 · 未发送给模型</small>
        : <MessageRow message={m}/>}
      {turn && turn.status!=='queued' && turn.status!=='running' && turn.outcome!=='WITHDRAWN' &&
        <button className="quiet revisit" data-side={m.role} onClick={()=>review({message:m,turn})}>{m.role==='assistant'&&m.candidates&&m.candidates.length>1?'候选 '+(m.candidates.findIndex(a=>a.id===m.id)+1)+'/'+m.candidates.length+' · ':m.originId?'已修订 · ':''}回到此处</button>}
    </Fragment>
  }
  return <>
    <div className="chat-log stack" role="region" aria-label="消息记录" ref={log} onScroll={e=>{
      const el=e.currentTarget
      follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<32
      setAway(!follow.current)
      if (follow.current) {setUnread(false);positions.delete(key)}
    }}>
      {canLoad && <button disabled={loading} onClick={()=>void load()}>{failed?'重新加载':'加载更早消息'}</button>}
      {snapshot && !messages?.length && <div className="chat-empty"><h2>想讨论什么？</h2><p>从一个问题开始，后续可以接着问。</p></div>}
      {older.map(row)}
      {messages?.map(row)}
    </div>
    {!selected && (away || unread) && <button className="chat-latest" onClick={latest}>{unread?'有新内容 · ':''}返回最新 ↓</button>}
  </>
}
