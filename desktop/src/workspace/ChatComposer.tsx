import { TextImport } from './TextImport'
import { useLayoutEffect, useRef, useState } from 'react'
import { storage } from './preferences'
import { Icon } from './Icon'

interface Props {
  text:string
  initial:{start:number;end:number}
  select:(value:string,start:number,end:number)=>void
  change:(value:string,start?:number,end?:number)=>void
  disabled:boolean
  send:()=>Promise<void>
  enqueue:boolean
  busy:boolean
  stop:()=>Promise<void>
}

export function ChatComposer({select,initial,text,change,disabled,send,busy,enqueue,stop}:Props) {
  const input=useRef<HTMLTextAreaElement>(null)
  const composing=useRef(false)
  const [expanded,expand]=useState(false)
  const [ctrl,setCtrl]=useState(()=>storage.getItem('amp.chat.shortcut')==='ctrl')
  const [stopping,setStopping]=useState(false)
  const [error,setError]=useState('')
  useLayoutEffect(()=>{
    const el=input.current
    if (!el) return
    el.style.height='auto'
    el.style.height=expanded?'34vh':Math.min(el.scrollHeight+2,window.innerHeight*.21)+'px'
  },[text,expanded])
  useLayoutEffect(()=>{input.current?.setSelectionRange(initial.start,initial.end)},[initial])
  function toggle() {expand(v=>!v);input.current?.focus()}
  async function stopTurn() {
    setStopping(true)
    setError('')
    try {await stop()}
    catch {setError('未确认停止，请核实当前回答状态。')}
    finally {setStopping(false);input.current?.focus()}
  }
  const shortcut=ctrl?'Ctrl + Enter':'Enter'
  return <div className="chat-composer">
    {error && <p role="alert">{error}</p>}
    <textarea ref={input} aria-label="对话输入" rows={2} maxLength={10000}
      placeholder={busy?'可先写下一条消息…':shortcut+' 发送，Shift + Enter 换行'}
      value={text} onChange={e=>change(e.target.value,e.target.selectionStart,e.target.selectionEnd)}
      onBlur={e=>{const el=e.currentTarget;select(el.value,el.selectionStart,el.selectionEnd)}}
      onSelect={e=>{const el=e.currentTarget;select(el.value,el.selectionStart,el.selectionEnd)}}
      onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing || composing.current || e.nativeEvent.keyCode===229) return
        if (e.key==='Escape' && expanded) {e.preventDefault();expand(false);return}
        if (e.key!=='Enter' || e.altKey) return
        if (e.ctrlKey && e.shiftKey) {e.preventDefault();toggle();return}
        if (e.shiftKey || (ctrl && !e.ctrlKey && !e.metaKey)) return
        e.preventDefault()
        if (!disabled && !e.repeat) void send()
      }}/>
    <div className="row">
      <TextImport text={text} insert={value=>{change(value);input.current?.focus()}}/>
      <button className="quiet" aria-pressed={expanded} title="Ctrl + Shift + Enter" onClick={toggle}>{expanded?'收起':'展开'}</button>
      <select aria-label="发送快捷键" value={ctrl?'ctrl':'enter'} onChange={e=>{
        storage.setItem('amp.chat.shortcut',e.target.value);setCtrl(e.target.value==='ctrl')
      }}><option value="enter">Enter 发送</option><option value="ctrl">Ctrl + Enter 发送</option></select>
      <small>{text.length} / 10000</small>
      {busy && <button className="danger" disabled={stopping} onClick={()=>void stopTurn()}><Icon name="stop"/>停止生成</button>}
      <button className="primary" disabled={disabled} onClick={()=>{void send();input.current?.focus()}}><Icon name="send"/>{enqueue?'加入队列':'发送消息'}</button>
    </div>
  </div>
}
