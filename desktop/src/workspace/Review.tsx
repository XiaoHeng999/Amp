import { eventTitle } from './titles'
import { Icon } from './Icon'
import { useSnapshotText } from './useSnapshotText'
import { memo, useState, useTransition } from 'react'
import type { TaskEvent, ActionView } from '../../shared/task-types'
import type { Mode } from '../../shared/workspace-view'

export const Timeline = memo(function Timeline({ events }: {events: TaskEvent[]}) {
  const [raw, show] = useState(false)
  const [count, setCount] = useState(50)
  const rows: TaskEvent[] = []
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (!event) continue
    const last = rows.at(-1)
    if (last && event.kind === 'model.text.delta' && last.kind === event.kind) { last.text = event.text + last.text; last.seq = event.seq }
    else if (rows.length === count) break
    else rows.push({...event})
  }
  const latest = events.at(-1)
  return <section className="card stack">
    <h2><Icon name="history" />执行记录</h2>
    {latest && <small>最新事件 #{latest.seq}：{eventTitle(latest)}</small>}
    {rows.at(-1)?.seq !== events[0]?.seq && <button onClick={() => setCount(n => n + 50)}>加载更早记录</button>}
    <ol className="feed">{rows.reverse().map(event => <li key={event.seq}>{eventTitle(event)}</li>)}</ol>
    <details onToggle={e => show(e.currentTarget.open)}><summary>原始事件 · {events.length}</summary>{raw && <pre>{events.map(e => '#' + e.seq + ' ' + e.kind + ' ' + e.text).join('\n')}</pre>}</details>
  </section>
})

export const Compare = memo(function Compare({ before, after, split, missing = false, complete = false }: {before: string; after: string; split: boolean; missing?: boolean; complete?: boolean}) {
  const [expanded, expand] = useState(false)
  const long = !complete && before.length + after.length > 50000
  const block = (text: string, label: string, sign: string) => <div>
    <small>{label} · {text.length === 0 ? '空内容' : text.endsWith('\n') ? '末尾有换行' : '末尾无换行'}</small>
    <pre>{sign + ' ' + (expanded || !long ? text : text.slice(0, 20000)).replace(/\r/g, '␍').replaceAll('\n','\n'+sign+' ') + '\n'}</pre>
  </div>
  return <>
    <div className={split ? 'comparison split' : 'comparison'}>
      {missing ? <small>新建文件</small> : block(before,'原稿','−')}
      {block(after,'目标内容','+')}
    </div>
    {long && !expanded && <button onClick={() => expand(true)}>显示完整内容</button>}
  </>
})

export function Review({ action, mode, disabled, respond, inspect }: {
  action: ActionView; mode: Mode; disabled: boolean
  respond: (choice: 'action.reject' | 'action.approve') => void; inspect: () => void
}) {
  const [full, expand] = useState(false)
  const [loading, transition] = useTransition()
  const snapshot = useSnapshotText(action.status === 'pending' ? action.original.base64 ?? '' : undefined, action.proposed.base64 ?? '')
  if (action.status !== 'pending') {
    const result = action.result
    if(result==='verified_removal') return <p role="status">{action.target} 已移除，可在文件检查点中重新创建。</p>
    if(action.status==='verify') return <section className="card stack" role="alert">
      <b>{action.target}</b>
      <strong>写入结果待人工核实</strong>
      <small>已登记 {action.attemptCount} 次写入意图。请比对磁盘文件和提案摘要，避免重复写入。</small>
      <code>{action.proposed.digest}</code>
    </section>
    const status=action.status==='intent'?'写入结果待核实，请勿重复操作':action.status==='expired'?'审批已过期':
      action.status==='conflict'?'文件已更改，旧提案失效':action.status==='rejected'?'提案已拒绝':
      action.status==='completed'?'已写入':'提案已失效'
    return <div className="card stack"><b>{action.status === 'completed' ? <span aria-hidden="true">🎉 </span> : <Icon name="file" />}{action.target}</b>
      <small>{status}</small>
      {result && <p className={action.status === 'completed' ? 'completed' : 'waiting'} role="status">{result === 'user_rejected' ? '已拒绝，原件保留' : result === 'preflight_conflict' ? '文件已改变，未写入。请重新检查。' : '操作已处理'} · 处理结果：{result}</p>}</div>
  }
  if (snapshot === undefined) return <p role="status">正在读取提案…</p>
  if (!snapshot) return <p role="alert">文件无法按 UTF-8 显示，已停用审批。</p>
  const {before,after,bytes} = snapshot
  const missing = action.original.kind === 'missing'
  const large = before.length + after.length > 50000
  return <section className="card stack proposal" aria-label="审批提案">
    <div className="row"><span className="pill waiting"><Icon name="clock" />待审批 · 尚未写入</span>
      <h2>{missing ? '新建' : '修改'} {action.target}</h2>
      {mode === 'assistant' && <button className="push" onClick={inspect}><Icon name="diff" />查看差异</button>}
    </div>
    {large && !full ? <button disabled={loading} onClick={() => transition(() => expand(true))}>{loading ? '正在展开…' : '加载完整提案后审阅'}</button> :
      <Compare before={before} after={after} split={mode !== 'assistant'} missing={missing} complete />}
    <div className="row"><small>仅此文件 · {bytes} 字节</small>
      <button className="push danger" disabled={disabled} onClick={() => respond('action.reject')}><Icon name="close" />拒绝提案</button>
      <button className="primary" disabled={disabled || (large && !full)} onClick={() => respond('action.approve')}><Icon name="check" />批准并写入</button>
    </div>
  </section>
}
