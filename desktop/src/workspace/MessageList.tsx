import { QuotedVersion } from './WorkLinks'
import Markdown from "react-markdown"
import gfm from "remark-gfm"
import { lazy, Suspense, memo, useState } from 'react'
import type { Message, DisplayPart } from '../../../contracts/conversation'

export function Copy({value,label}:{value:string;label:string}) {
  const [state,setState] = useState('')
  return <button className="quiet copy" aria-label={label} onBlur={()=>setState('')}
    onClick={()=>{navigator.clipboard.writeText(value).then(()=>setState('已复制')).catch(()=>setState('复制失败'))}}>
    <span aria-live="polite">{state || label}</span>
  </button>
}

const roles = {user:'你',assistant:'Amp',tool:'工具',system:'系统'}
const Highlight = lazy(()=>import('./Highlight'))
function PartRenderer({part,rich}:{part:DisplayPart;rich:boolean}) {
  if (part.kind==='unsupported') return <small>暂不支持的内容 · {part.originalKind}</small>
  if (!rich) return <p>{part.text}</p>
  return <div className="chat-markdown"><Markdown remarkPlugins={[gfm]} skipHtml components={{
    a:({children})=><span>{children}</span>,
    img:({alt})=><small>[图片 · {alt || '未加载'}]</small>,
    table:({children})=><div className="chat-table"><table>{children}</table></div>,
    pre:({node,children})=>{
      const pos = node?.position
      const raw = pos && part.text.slice(pos.start.offset,pos.end.offset)
      const fence = raw && /^ *(\x60{3,}|~{3,}) *([^\s]*)[^\r\n]*(?:\r\n?|\n)/.exec(raw)
      if (!raw || !fence || !fence[1]) return <pre>{children}</pre>
      const lang = fence[2] ?? ''
      const body = raw.slice(fence[0].length)
      const end = body.lastIndexOf('\n')+1
      const last = body.slice(end).trim()
      const source = last.startsWith(fence[1]) && [...last].every(c=>c===last[0]) ? body.slice(0,end) : body
      return <section className="chat-code"><div className="row"><small>{lang || '纯文本'}</small>
        <Copy value={source} label="复制代码"/></div>
        <pre><code>{lang?<Suspense fallback={source}><Highlight source={source} lang={lang}/></Suspense>:source}</code></pre></section>
    }
  }}>{part.text}</Markdown></div>
}

export const MessageRow = memo(function MessageRow({message:m}:{message:Message}) {
  const text = m.parts.map(p=>p.kind==='text'?p.text:'').join('')
  return <article data-message={m.id} data-role={m.role} tabIndex={-1}>
    <small>{roles[m.role]}{m.state==='partial'?' · 回复未完成':''}</small>
    {m.parts.map((part,i)=><PartRenderer key={i} part={part} rich={m.role==='assistant' && m.state==='final'}/>)}
    {m.role==='user' && text.includes('历史成果 ') && <QuotedVersion text={text}/>}
    {text && m.state!=='streaming' && <Copy value={text} label="复制消息"/>}
  </article>
})
