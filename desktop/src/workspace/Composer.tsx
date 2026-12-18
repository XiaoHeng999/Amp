import { taskTitle } from './titles'
import { Icon } from './Icon'
import { useLayoutEffect, useRef, useState } from 'react'
import { Badge } from './Controls'
import type { TaskSnapshot } from '../../shared/task-types'

interface Draft { text: string; start: number; end: number }
export type Drafts = Map<string, Draft>

export function Composer({ drafts, scope, reply, submit, disabled }: {
  drafts: Drafts; scope: string; reply?: boolean; disabled: boolean; submit: (text: string, startNow: boolean) => Promise<boolean>
}) {
  const [text, setText] = useState(drafts.get(scope)?.text ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const saved = drafts.get(scope)
    if (saved) input.current?.setSelectionRange(saved.start,saved.end)
  }, [drafts, scope])
  const submitting = useRef(false)
  const [sending, setSending] = useState(false)
  const remember = (el: HTMLTextAreaElement) => {
    drafts.set(scope, { text: el.value, start: el.selectionStart, end: el.selectionEnd })
  }
  const send = async (startNow = false) => {
    if (submitting.current || !text.trim() || disabled) return
    submitting.current = true
    setSending(true)
    const draft = drafts.get(scope)
    try {
      if (await submit(text, startNow) && drafts.get(scope) === draft) {
        drafts.delete(scope)
        setText('')
      }
    } finally { submitting.current = false; setSending(false) }
  }
  return <form className={reply ? 'composer reply' : 'composer new-task'} onSubmit={e => { e.preventDefault(); send().catch(console.error) }}>
    <textarea ref={input} rows={2} maxLength={10000} value={text} aria-label={reply ? '回复' : '目标'}
      placeholder={reply ? '输入回复…' : '描述你想完成的任务…'}
      onSelect={e => remember(e.currentTarget)}
      onChange={e => { remember(e.target); setText(e.target.value) }} />
    {!reply && <small>立即开始可能调用模型，文件写入仍需审批。</small>}
    <div className="row">
      {reply && <small>回复当前问题</small>}
      <button className={reply ? 'primary push' : 'push'} disabled={disabled || sending || !text.trim()}><Icon name={sending ? 'spinner' : reply ? 'send' : 'plus'} />{sending ? '提交中…' : reply ? '提交回复' : '创建任务'}</button>
      {!reply && <button type="button" className="primary" disabled={disabled || sending || !text.trim()}
        onClick={()=>{send(true).catch(console.error)}}>创建并开始</button>}
    </div>
  </form>
}

export function Navigator({ workspace, choose, tasks, active, select }: {
  workspace: string; choose: () => void; tasks: TaskSnapshot[]; active: string; select: (id: string) => void
}) {
  const [query, search] = useState('')
  const filter = query.trim().toLowerCase()
  const matches = tasks.filter(t => taskTitle(t.goal).toLowerCase().includes(filter))
  return <>
    <small className="path" title={workspace}>工作区：{workspace || '未选择'}</small>
    <button onClick={choose}><Icon name="folder" />选择工作区</button>
    <h3>最近任务</h3>
    <div className="search-field"><Icon name="search" /><input type="search" aria-label="搜索任务" placeholder="搜索任务" value={query} onChange={e => search(e.target.value)} /></div>
    {filter && !matches.length && <div className="stack">
      <small role="status">未找到匹配的任务</small>
      <button onClick={() => search('')}>清除搜索</button>
    </div>}
    <div className="tasks">{matches.map(t =>
      <button key={t.id} aria-pressed={t.id === active} onClick={() => select(t.id)} title={taskTitle(t.goal)}>
        <span>{taskTitle(t.goal)}</span><Badge status={t.status} />
      </button>)}</div>
  </>
}
