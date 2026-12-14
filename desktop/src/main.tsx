import './styles/base.css'
import React, { useEffect, useState } from 'react'
import { useHost, useSession } from './session/useSession'
import type { ArtifactDetail } from '../shared/task-types'
import { readRecentTaskId, saveRecentTaskId } from '../shared/recent-task'
import { Shell } from './workspace/Shell'
import { Badge, Empty, InlineError } from './workspace/Controls'
import { reduceView } from '../shared/workspace-view'
function RenderPreview({ workspace, jobId }: { workspace: string; jobId: string }): React.JSX.Element {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    window.amp.getPreviewImage(workspace, jobId).then(value => {
      if (active) setImage(value)
    }).catch(() => { if (active) setError('渲染图加载失败') })
    return () => { active = false }
  }, [workspace, jobId])
  return <div>
    {image ? <img alt="当前版本渲染图" style={{ maxWidth: '100%' }} src={`data:image/png;base64,${image}`} /> : <p>{error || '正在加载渲染图…'}</p>}
    <button type="button" onClick={() => {
      window.amp.openPreviewProject(workspace, jobId).catch(() => { setError('工程打开失败') })
    }}>打开对应工程</button>
    {image && error && <p role="alert">{error}</p>}
  </div>
}

function App(): React.JSX.Element {
  const status = useHost()
  const [goal, setGoal] = useState('')
  const [workspace, setWorkspace] = useState(() => localStorage.getItem('amp.workspace') ?? '')
  const [taskId, setTaskId] = useState(() => readRecentTaskId(localStorage) ?? '')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [view, dispatch] = React.useReducer(reduceView, { mode: 'assistant', selection: { kind: 'task' } })
  const { tasks, selectedTask, questions, action, preview, events, latestEvent, artifacts, previewJobs, testReports, browserResults, cuaObservations, pcbDeliveries, errors } = useSession(workspace, taskId, status.state === 'ready')
  const [answer, setAnswer] = useState('')
  const [selectedPcbDeliveryId, setSelectedPcbDeliveryId] = useState('')
  const [selectedBrowserResultId, setSelectedBrowserResultId] = useState('')
  const [selectedReportId, setSelectedReportId] = useState('')
  const [version, selectVersion] = useState(1)
  const [selectedArtifactId, setSelectedArtifactId] = useState('')
  const [artifactDetail, setArtifactDetail] = useState<ArtifactDetail | null>(null)
  useEffect(() => {
    if (!workspace || !selectedArtifactId) { setArtifactDetail(null); return }
    let active = true
    window.amp.getArtifact(workspace, selectedArtifactId).then(value => { if (active) setArtifactDetail(value) }).catch((error: unknown) => { if (active) setMessage(String(error)) })
    return () => { active = false }
  }, [workspace, selectedArtifactId])
  const [busy, setBusy] = useState(false)
  const command = async (name: string, fields: Record<string, string>): Promise<void> => {
    if (busy || !workspace) return
    setBusy(true)
    try { await window.amp.sendCommand(workspace, name, fields); setMessage('命令已提交') }
    catch (error) { setMessage(String(error)) }
    finally { setBusy(false) }
  }
  const create = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!goal.trim() || !workspace || submitting) return
    setSubmitting(true)
    setMessage('')
    try {
      const result = await window.amp.createTask(workspace, goal, crypto.randomUUID())
      saveRecentTaskId(localStorage, result.taskId)
      setTaskId(result.taskId)
      setGoal('')
    } catch (error) { setMessage(String(error)) }
    finally { setSubmitting(false) }
  }
  const selectedPreview = previewJobs.find(j => j.status === 'completed' && j.projectVersion === version)
  const timeline = <section className="card stack">
    {latestEvent && <p>最新事件 #{latestEvent.seq}：{latestEvent.text}</p>}
    <h2>步骤时间线</h2>
    <ol>{events.map(event => <li key={event.seq}>#{event.seq} · {event.kind} · {event.text}</li>)}</ol>
  </section>
  return <Shell mode={view.mode} change={mode => dispatch({mode})} connection={
    <p role="status">{status.state === 'starting' ? '正在连接 Host…' : status.state === 'ready' ? 'Host 已连接' : `Host 连接失败：${status.message}`}</p>
  } navigation={<>
    <p>工作区：{workspace || '未选择'}</p>
    <button type="button" onClick={() => { window.amp.chooseWorkspace().then(value => { if (value) { localStorage.setItem('amp.workspace', value); localStorage.removeItem('amp.recentTaskId'); setWorkspace(value); setTaskId(''); setSelectedArtifactId('') } }).catch((error: unknown) => { setMessage(String(error)) }) }}>选择工作区</button>
    <h2>任务</h2>
    <ul>{tasks.map(task => <li key={task.id}><button type="button" onClick={() => { setSelectedArtifactId(''); setTaskId(task.id); saveRecentTaskId(localStorage, task.id) }}>{task.goal} · {task.status}</button></li>)}</ul>
  </>} inspector={<>
    <h2>任务详情</h2>
    {selectedTask ? <><Badge status={selectedTask.status} /><p>{selectedTask.goal}</p></> : <small>尚未选择任务</small>}
    {view.mode === 'studio' && timeline}
  </>}>
    {errors.map((e,i) => <InlineError key={i} {...e} />)}
    {!taskId && <Empty title={workspace ? '从一个目标开始' : '选择工作区开始创作'}>在这里查看任务进度、审阅提案和管理成果。</Empty>}
    {selectedTask && <div className="row"><Badge status={selectedTask.status} /><h1>{selectedTask.goal}</h1></div>}
    <div className="row">
    {taskId && <p>Task ID: <code>{taskId}</code></p>}
    {(selectedTask?.status === 'ready' || selectedTask?.status === 'completed') && <button disabled={busy} onClick={() => { command('task.start', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}>{selectedTask.status === 'completed' ? '再次运行' : '开始任务'}</button>}
    {selectedTask && ['ready', 'running', 'waiting'].includes(selectedTask.status) && <button disabled={busy} onClick={() => { command('task.cancel', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}>取消任务</button>}
    </div>
    {selectedTask?.status === 'waiting' && <section><h2>等待处理</h2>{questions.map(question => <form key={question.id} onSubmit={event => { event.preventDefault(); command('task.reply', { questionId: question.id, answer }).then(() => { setAnswer('') }).catch((error: unknown) => { setMessage(String(error)) }) }}><p>{question.text}</p><label>回复<input value={answer} onChange={event => { setAnswer(event.target.value) }} /></label><button disabled={busy || !answer.trim()}>提交回复</button></form>)}{action?.status === 'pending' && <p>等待审批：{action.target}</p>}</section>}
    {action && <section><h2>动作 {action.actionId}</h2><p>{action.target} · {action.status}</p>{action.result && <p role="status">处理结果：{action.result}</p>}<pre>{preview}</pre>{action.status === 'pending' && <><button disabled={busy} onClick={() => { command('action.approve', { actionId: action.actionId }).catch((error: unknown) => { setMessage(String(error)) }) }}>批准</button><button disabled={busy} onClick={() => { command('action.reject', { actionId: action.actionId }).catch((error: unknown) => { setMessage(String(error)) }) }}>拒绝</button></>}</section>}
    {previewJobs.length > 0 && <section><h2>预览版本</h2><ul>{previewJobs.map(job => <li key={job.id}><button type="button" onClick={() => { selectVersion(job.projectVersion) }}>版本 {job.projectVersion} · {job.status}</button></li>)}</ul><p>当前选择：版本 {version}</p>{selectedPreview && <RenderPreview key={selectedPreview.id} workspace={workspace} jobId={selectedPreview.id} />}</section>}
    {testReports.length > 0 && <section><h2>项目测试报告</h2><ul>{testReports.map(report => <li key={report.id}><button type="button" onClick={() => { setSelectedReportId(report.id) }}>变更集 {report.changeSetId} · 退出码 {report.exitCode ?? '无'}</button></li>)}</ul>{testReports.filter(report => report.id === selectedReportId).map(report => <div key={report.id}><p>报告 ID：{report.id}</p><pre>{report.failures.join('\n')}</pre><pre>{report.diff}</pre></div>)}</section>}
    {browserResults.length > 0 && <section><h2>浏览器结果</h2><ul>{browserResults.map(result => <li key={result.id}><button type="button" onClick={() => { setSelectedBrowserResultId(result.id) }}>{result.resultUrl}</button></li>)}</ul>{browserResults.filter(result => result.id === selectedBrowserResultId).map(result => <div key={result.id}><p>来源：{result.sourceUrl}</p><img src={`data:image/png;base64,${result.base64}`} alt="提交结果页面快照" /></div>)}</section>}
    {cuaObservations.length > 0 && <section><h2>窗口操作截图</h2>{cuaObservations.map(observation => <div key={observation.runId}><p>Run {observation.runId} · {observation.windowTitle}</p><img src={`data:image/png;base64,${observation.beforeBase64}`} alt="输入前窗口" />{observation.afterBase64 && <img src={`data:image/png;base64,${observation.afterBase64}`} alt="输入后窗口" />}</div>)}</section>}
    {pcbDeliveries.length > 0 && <section><h2>PCB 交付</h2><ul>{pcbDeliveries.map(delivery => <li key={delivery.id}><button type="button" onClick={() => { setSelectedPcbDeliveryId(delivery.id) }}>版本 {delivery.version} · {delivery.issues.length} 个问题</button></li>)}</ul>{pcbDeliveries.filter(delivery => delivery.id === selectedPcbDeliveryId).map(delivery => <div key={delivery.id}><img src={`data:image/svg+xml;base64,${delivery.previewBase64}`} alt={`板图版本 ${delivery.version}`} /><ul>{delivery.issues.map(issue => <li key={issue.code}>{issue.code}：{issue.detail}</li>)}</ul><button type="button" onClick={() => { window.amp.openPcbProject(workspace, delivery.id).catch((error: unknown) => { setMessage(String(error)) }) }}>打开此版本工程</button></div>)}</section>}
    {artifacts.length > 0 && <section><h2>成果版本</h2><ul>{artifacts.map(artifact => <li key={artifact.id}><button onClick={() => { setSelectedArtifactId(artifact.id) }}>版本 {artifact.version} · {artifact.target}</button></li>)}</ul>{artifactDetail && <><p>成果 ID：{artifactDetail.id} · 动作：{artifactDetail.actionId}</p><pre>{artifactDetail.diff}</pre><button onClick={() => { window.amp.openArtifact(workspace, artifactDetail.id).catch((error: unknown) => { setMessage(String(error)) }) }}>打开此版本文件</button></>}</section>}
    {view.mode !== 'studio' && taskId && timeline}
    {message && <p role="alert">{message}</p>}
    <form onSubmit={(event) => { create(event).catch((error: unknown) => { setMessage(String(error)) }) }}>
      <label htmlFor="goal">目标</label>
      <input id="goal" value={goal} onChange={event => { setGoal(event.target.value) }} maxLength={10000} />
      <button type="submit" disabled={status.state !== 'ready' || submitting || !goal.trim() || !workspace}>创建任务</button>
    </form>
  </Shell>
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
