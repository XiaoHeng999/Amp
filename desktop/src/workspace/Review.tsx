import { Icon } from './Icon'
import { useState } from 'react'
import type { TaskEvent, ActionView } from '../../shared/task-types'
import type { Mode } from '../../shared/workspace-view'

export function Timeline({ events }: {events: TaskEvent[]}) {
  const rows: TaskEvent[] = []
  for (const event of events) {
    const last = rows.at(-1)
    if (last && event.kind === 'model.text.delta' && last.kind === event.kind) last.text += event.text
    else rows.push({...event})
  }
  const latest = events.at(-1)
  return <section className="card stack">
    <h2><Icon name="history" />执行记录</h2>
    {latest && <small>最新事件 #{latest.seq}：{latest.text}</small>}
    <ol className="feed">{rows.map(event => <li key={event.seq}>{event.text}</li>)}</ol>
    <details><summary>原始事件 · {events.length}</summary><pre>{events.map(e => '#' + e.seq + ' ' + e.kind + ' ' + e.text).join('\n')}</pre></details>
  </section>
}

export function decodeText(value: string) {
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0))
  return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes)
}

export function Compare({ before, after, split, missing = false, complete = false }: {before: string; after: string; split: boolean; missing?: boolean; complete?: boolean}) {
  const [expanded, expand] = useState(false)
  const long = !complete && before.length + after.length > 50000
  const block = (text: string, label: string, sign: string) => <div>
    <small>{label} · {text.length === 0 ? '空内容' : text.endsWith('\n') ? '末尾有换行' : '末尾无换行'}</small>
    <pre>{(expanded || !long ? text : text.slice(0, 20000)).replace(/\r/g, '␍').split('\n').map((line,i) =>
      <span key={i}>{sign} {line}{'\n'}</span>)}</pre>
  </div>
  return <>
    <div className={split ? 'comparison split' : 'comparison'}>
      {missing ? <small>新建文件</small> : block(before,'原稿','−')}
      {block(after,'目标内容','+')}
    </div>
    {long && !expanded && <button onClick={() => expand(true)}>显示完整内容</button>}
  </>
}

export function Review({ action, mode, disabled, respond, inspect }: {
  action: ActionView; mode: Mode; disabled: boolean
  respond: (choice: 'action.reject' | 'action.approve') => void; inspect: () => void
}) {
  const [full, expand] = useState(false)
  if (action.status !== 'pending') {
    const result = action.result
    return <div className="card stack"><b>{action.status === 'completed' ? <span aria-hidden="true">🎉 </span> : <Icon name="file" />}{action.target}</b>
      {result && <p className={action.status === 'completed' ? 'completed' : 'waiting'} role="status">{result === 'user_rejected' ? '已拒绝，原件保留' : result === 'preflight_conflict' ? '文件已改变，未写入。请重新检查。' : '操作已处理'} · 处理结果：{result}</p>}</div>
  }
  let before: string, after: string
  try {
    before = decodeText(action.original.base64 ?? '')
    after = decodeText(action.proposed.base64 ?? '')
  } catch { return <p role="alert">文件无法按 UTF-8 显示，已停用审批。</p> }
  const missing = action.original.kind === 'missing'
  const large = before.length + after.length > 50000
  return <section className="card stack proposal" aria-label="审批提案">
    <div className="row"><span className="pill waiting"><Icon name="clock" />待审批 · 尚未写入</span>
      <h2>{missing ? '新建' : '修改'} {action.target}</h2>
      {mode === 'assistant' && <button className="push" onClick={inspect}><Icon name="diff" />查看差异</button>}
    </div>
    {large && !full ? <button onClick={() => expand(true)}>加载完整提案后审阅</button> :
      <Compare before={before} after={after} split={mode !== 'assistant'} missing={missing} complete />}
    <div className="row"><small>仅此文件 · {new TextEncoder().encode(after).length} 字节</small>
      <button className="push danger" disabled={disabled} onClick={() => respond('action.reject')}><Icon name="close" />拒绝提案</button>
      <button className="primary" disabled={disabled || (large && !full)} onClick={() => respond('action.approve')}><Icon name="check" />批准并写入</button>
    </div>
  </section>
}
