import { useRef, useState } from 'react'
import { Icon } from './Icon'

// Local text preview only. Nothing enters the prompt until the user explicitly inserts it.
export function TextImport({text,insert}:{text:string;insert:(value:string)=>void}) {
  const picker=useRef<HTMLInputElement>(null)
  const [preview,setPreview]=useState('')
  const [error,setError]=useState('')
  const generation=useRef(0)
  async function read(file:File) {
    const request=++generation.current
    setPreview('')
    setError('')
    if (file.size>40000 || !/\.(md|txt|csv|json|log|ts|js|py|css)$/i.test(file.name)) {
      setError('请选择 40 KB 以内的 UTF-8 文本文件。')
      return
    }
    try {
      const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      if (request!==generation.current) return
      if (content.includes('\0') || !content.trim()) throw new Error()
      setPreview('【'+file.name+'】\n'+content)
    } catch {if(request===generation.current) setError('文件为空或无法按 UTF-8 文本读取。')}
  }
  const combined=text+(text?'\n\n':'')+preview
  return <>
    <input hidden type="file" ref={picker} accept=".md,.txt,.csv,.json,.log,.ts,.js,.py,.css" onChange={e=>{
      const file=e.target.files?.[0]
      e.target.value=''
      if (file) void read(file)
    }}/>
    <button className="quiet" title="插入文本文件" aria-label="插入文本文件" onClick={()=>picker.current?.click()}><Icon name="file"/></button>
    {error && <small role="alert">{error}</small>}
    {preview && <div className="chat-preview">
      <small>请检查隐私信息。插入后，文件名和下列文字会随草稿一起发送。</small>
      <pre>{preview}</pre>
      <button onClick={()=>setPreview('')}>移除</button>
      <button disabled={combined.length>10000} onClick={()=>{insert(combined);setPreview('')}}>
        {combined.length>10000?'超出消息长度限制':'插入草稿'}</button>
    </div>}
  </>
}
