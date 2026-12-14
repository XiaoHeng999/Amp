import { Icon } from './Icon'
import { useLayout } from './Layout'
import React, { useEffect, useState } from 'react'
import { modes, labels, type Mode } from '../../shared/workspace-view'
import '../styles/shell.css'

interface ShellProps {
  workspace: string
  scope: string
  mode: Mode
  change: (mode: Mode) => void
  connection: React.ReactNode
  navigation: React.ReactNode
  inspector: React.ReactNode
  children: React.ReactNode
}

export function Shell({ workspace, scope, mode, change, connection, navigation, inspector, children }: ShellProps) {
  const layoutId = JSON.stringify([workspace,mode])
  const { left, right, settings, save, compact } = useLayout(layoutId)
  const surface = React.useRef<HTMLElement>(null)
  const offsets = React.useRef(new Map<string, number>())
  React.useLayoutEffect(() => {
    const node = surface.current
    if (!node) return
    const id = scope + mode
    node.scrollTop = offsets.current.get(id) ?? 0
    return () => { offsets.current.set(id,node.scrollTop) }
  }, [scope, mode])
  const divider = (side: 'left' | 'right') => <input type="range" min="200" max="360" className={'divider ' + side}
    aria-label={side === 'left' ? '调整导航栏' : '调整详情栏'}
    value={side === 'left' ? left : right} onChange={e => save(layoutId+side,e.target.value)}
    onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) }}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const width = side === 'left' ? e.clientX : window.innerWidth - e.clientX
      save(layoutId+side,String(Math.max(200,Math.min(360,Math.round(width)))))
    }} />
  const [drawer, show] = useState<'nav' | 'info' | null>(null)
  const opener = React.useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!drawer) return
    const panel = document.querySelector<HTMLElement>('aside.' + drawer)
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    panel?.focus()
    return () => { opener.current?.focus() }
  }, [drawer])
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.settings')) document.querySelector('.settings')?.removeAttribute('open')
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        show(null)
        document.querySelector('.settings')?.removeAttribute('open')
      }
      if (drawer && event.key === 'Tab') {
        const panel = document.querySelector('aside.' + drawer)
        const items = panel?.querySelectorAll<HTMLElement>('summary, input, button:not(:disabled), select')
        if (!items?.length) { event.preventDefault(); return }
        const last = items[items.length-1]
        if (event.shiftKey && (document.activeElement === items[0] || document.activeElement === panel)) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          items[0]?.focus()
        }
      }
      if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return
      if (event.target instanceof HTMLElement && event.target.closest('input,textarea,select,[contenteditable]')) return
      const next = modes[Number(event.key) - 1]
      if (next) { event.preventDefault(); show(null); change(next) }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key)
    }
  }, [change, drawer])
  return <div className="shell" style={{'--left':left+'px','--right':right+'px'} as React.CSSProperties} data-mode={mode} data-compact={compact} data-drawer={drawer}>
    <header className="bar row">
      <button className="nav-toggle quiet" aria-label="任务导航" onClick={() => show(drawer === 'nav' ? null : 'nav')}><Icon name="menu" /></button>
      <strong className="brand"><i>A</i> Amp</strong>
      <div className="switch" role="group" aria-label="工作模式">{modes.map((item, i) =>
        <button key={item} title={'Ctrl / ⌘ + ' + (i+1)} aria-pressed={mode === item} onClick={() => { show(null); change(item) }}><Icon name={item} />{labels[item]}</button>)}</div>
      <div className="push">{connection}</div>
      {settings}
      <button className="info-toggle quiet" onClick={() => show(drawer === 'info' ? null : 'info')}><Icon name="panel" />详情</button>
    </header>
    {drawer && <button aria-label="关闭侧栏" className="scrim" onClick={() => show(null)} />}
    <aside tabIndex={-1} className="nav stack" onClick={e => { if (e.target instanceof Element && e.target.closest('button')) show(null) }}>{navigation}</aside>
    {divider('left')}
    {divider('right')}
    <main ref={surface} className="surface stack" tabIndex={-1}>{children}</main>
    <aside tabIndex={-1} className="info stack">{inspector}</aside>
  </div>
}
