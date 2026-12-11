import React, { useEffect, useState } from 'react'
import type { AmpBridge, HostStatus } from '../shared/host-status'

declare global { interface Window { amp: AmpBridge } }

function App(): React.JSX.Element {
  const [status, setStatus] = useState<HostStatus>({ state: 'starting' })
  useEffect(() => {
    let active = true
    let updated = false
    const unsubscribe = window.amp.onHostStatus(value => { updated = true; setStatus(value) })
    window.amp.getHostStatus().then(value => { if (active && !updated) setStatus(value) }).catch((error: unknown) => { if (active) setStatus({ state: 'failed', message: String(error) }) })
    return () => { active = false; unsubscribe() }
  }, [])
  return <main style={{ fontFamily: 'system-ui', padding: 32 }}>
    <h1>Amp</h1>
    <p role="status">{status.state === 'starting' ? '正在连接 Host…' : status.state === 'ready' ? 'Host 已连接' : `Host 连接失败：${status.message}`}</p>
  </main>
}

import { createRoot } from 'react-dom/client'

const rootElement = document.getElementById('root')
if (rootElement === null) {
  throw new Error('Amp 页面缺少 #root 挂载节点')
}

createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
