import React, { useEffect, useState } from 'react'
import type { HostStatus } from '../shared/host-status'


function App(): React.JSX.Element {
  const [status, setStatus] = useState<HostStatus>({ state: 'starting' })
  const [goal, setGoal] = useState('')
  const [taskId, setTaskId] = useState('')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const create = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!goal.trim() || submitting) return
    setSubmitting(true)
    setMessage('')
    try {
      const result = await window.amp.createTask(goal, crypto.randomUUID())
      setTaskId(result.taskId)
      setGoal('')
    } catch (error) { setMessage(String(error)) }
    finally { setSubmitting(false) }
  }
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
    <form onSubmit={(event) => { create(event).catch((error: unknown) => { setMessage(String(error)) }) }}>
      <label htmlFor="goal">目标</label>
      <input id="goal" value={goal} onChange={event => { setGoal(event.target.value) }} maxLength={10000} />
      <button type="submit" disabled={status.state !== 'ready' || submitting || !goal.trim()}>创建任务</button>
    </form>
    {taskId && <p>Task ID: <code>{taskId}</code></p>}
    {message && <p role="alert">{message}</p>}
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
