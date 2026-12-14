import React, { useEffect, useState } from 'react'
import { modes, labels, type Mode } from '../../shared/workspace-view'
import '../styles/shell.css'

interface ShellProps {
  mode: Mode
  change: (mode: Mode) => void
  connection: React.ReactNode
  navigation: React.ReactNode
  inspector: React.ReactNode
  children: React.ReactNode
}

export function Shell({ mode, change, connection, navigation, inspector, children }: ShellProps) {
  const [drawer, show] = useState<'nav' | 'info' | null>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') show(null)
      if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return
      if (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable]')) return
      const next = modes[Number(event.key) - 1]
      if (next) { event.preventDefault(); change(next) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [change])
  return <div className="shell" data-mode={mode} data-drawer={drawer}>
    <header className="bar row">
      <button className="nav-toggle quiet" aria-label="任务导航" onClick={() => show(drawer === 'nav' ? null : 'nav')}>☰</button>
      <strong className="brand"><i>A</i> Amp</strong>
      <div className="switch" role="group" aria-label="工作模式">{modes.map((item, i) =>
        <button key={item} title={'Ctrl / ⌘ + ' + (i+1)} aria-pressed={mode === item} onClick={() => { show(null); change(item) }}>{labels[item]}</button>)}</div>
      <div className="push">{connection}</div>
      <button className="info-toggle quiet" onClick={() => show(drawer === 'info' ? null : 'info')}>详情</button>
    </header>
    {drawer && <button aria-label="关闭侧栏" className="scrim" onClick={() => show(null)} />}
    <aside className="nav stack" onClick={e => { if (e.target instanceof Element && e.target.closest('button')) show(null) }}>{navigation}</aside>
    <main className="surface stack" tabIndex={-1}>{children}</main>
    <aside className="info stack">{inspector}</aside>
  </div>
}
