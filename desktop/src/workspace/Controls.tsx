import { Icon } from './Icon'
import React from 'react'

const symbols: Record<string, import('./Icon').SymbolName> = {
  ready:'play', running:'spinner', waiting:'clock', completed:'check', failed:'alert', cancelled:'stop',
}
const names: Record<string, string> = {
  ready: '待开始', running: '执行中', waiting: '等待处理', completed: '已完成', failed: '失败', cancelled: '已取消',
}
export function Badge({ status }: {status: string}) {
  return <span className={'pill ' + status}><Icon name={symbols[status] ?? 'clock'} />{names[status] ?? status}</span>
}

export function Empty({ title, children }: React.PropsWithChildren<{title: string}>) {
  return <div className="empty"><h2>{title}</h2>{children}</div>
}

export function InlineError({ message, retry }: {message: string; retry: () => void}) {
  return <div role="alert" className="row"><Icon name="alert" />{message}<button onClick={retry}>重试</button></div>
}
