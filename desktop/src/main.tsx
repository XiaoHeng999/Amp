import React from 'react'
import { createRoot } from 'react-dom/client'

const rootElement = document.getElementById('root')
if (rootElement === null) {
  throw new Error('Amp 页面缺少 #root 挂载节点')
}

createRoot(rootElement).render(
  <React.StrictMode>
    <main style={{ fontFamily: 'system-ui', padding: 32 }}>
      <h1>Amp</h1>
      <p>桌面端基础环境已就绪。</p>
    </main>
  </React.StrictMode>,
)
