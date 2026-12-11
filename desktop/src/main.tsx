import React from 'react'
import { createRoot } from 'react-dom/client'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <main style={{ fontFamily: 'system-ui', padding: 32 }}>
      <h1>Amp</h1>
      <p>桌面端基础环境已就绪。</p>
    </main>
  </React.StrictMode>,
)
