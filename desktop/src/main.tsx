import React, { useEffect, useState } from 'react'
import type { HostStatus } from '../shared/host-status'
import type { ActionView, ArtifactDetail, ArtifactView, BrowserResultView, CodingTestReportView, CuaObservationView, PcbDeliveryView, PreviewJobView, TaskEvent, TaskSnapshot, WaitingQuestion } from '../shared/task-types'
import { readRecentTaskId, saveRecentTaskId } from '../shared/recent-task'
import { mergeEvents } from '../shared/event-feed'
import { archivePreview, selectPreviewVersion, type PreviewSelection } from '../shared/preview-selection'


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
  const [status, setStatus] = useState<HostStatus>({ state: 'starting' })
  const [goal, setGoal] = useState('')
  const [workspace, setWorkspace] = useState(() => localStorage.getItem('amp.workspace') ?? '')
  const [taskId, setTaskId] = useState(() => readRecentTaskId(localStorage) ?? '')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [latestEvent, setLatestEvent] = useState<TaskEvent | null>(null)
  const [events, setEvents] = useState<TaskEvent[]>([])
  const [tasks, setTasks] = useState<TaskSnapshot[]>([])
  const [selectedTask, setSelectedTask] = useState<TaskSnapshot | null>(null)
  const [questions, setQuestions] = useState<WaitingQuestion[]>([])
  const [answer, setAnswer] = useState('')
  const [action, setAction] = useState<ActionView | null>(null)
  const [preview, setPreview] = useState('')
  const [artifacts, setArtifacts] = useState<ArtifactView[]>([])
  const [previewJobs, setPreviewJobs] = useState<PreviewJobView[]>([])
  const [testReports, setTestReports] = useState<CodingTestReportView[]>([])
  const [browserResults, setBrowserResults] = useState<BrowserResultView[]>([])
  const [cuaObservations, setCuaObservations] = useState<CuaObservationView[]>([])
  const [pcbDeliveries, setPcbDeliveries] = useState<PcbDeliveryView[]>([])
  const [selectedPcbDeliveryId, setSelectedPcbDeliveryId] = useState('')
  const [selectedBrowserResultId, setSelectedBrowserResultId] = useState('')
  const [selectedReportId, setSelectedReportId] = useState('')
  const [previewSelection, setPreviewSelection] = useState<PreviewSelection>({ selectedVersion: 1, byVersion: {} })
  useEffect(() => { setPreviewJobs([]); setPreviewSelection({ selectedVersion: 1, byVersion: {} }); setTestReports([]); setSelectedReportId(''); setBrowserResults([]); setSelectedBrowserResultId(''); setCuaObservations([]); setPcbDeliveries([]); setSelectedPcbDeliveryId('') }, [taskId])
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
  useEffect(() => {
    if (status.state !== 'ready' || !workspace) { setTasks([]); return }
    let active = true
    const load = (): void => { window.amp.listTasks(workspace).then(value => { if (active) setTasks(value) }).catch((error: unknown) => { if (active) setMessage(String(error)) }) }
    load()
    const timer = window.setInterval(load, 1500)
    return () => { active = false; window.clearInterval(timer) }
  }, [status.state, workspace, taskId])
  useEffect(() => {
    if (status.state !== 'ready' || !taskId || !workspace) return
    let active = true
    let cursor = 0
    let inFlight = false
    const refresh = async (): Promise<void> => {
      if (inFlight) return
      inFlight = true
      try {
        const next = await window.amp.getEvents(workspace, taskId, cursor)
        if (active) {
          setEvents(current => mergeEvents(current, next))
          cursor = Math.max(cursor, ...next.map(event => event.seq))
          if (next.length) setLatestEvent(mergeEvents([], next).at(-1) ?? null)
        }
      } catch (error) { if (active) setMessage(String(error)) }
      finally { inFlight = false }
    }
    setEvents([])
    setLatestEvent(null)
    window.amp.getTask(workspace, taskId).then(async task => {
      if (!task) throw new Error('最近任务不存在')
      if (active) setSelectedTask(task)
      await refresh()
      if (active) setMessage('')
    }).catch((error: unknown) => { if (active) { setLatestEvent(null); setMessage(String(error)) } })
    const timer = window.setInterval(() => { refresh().catch((error: unknown) => { if (active) setMessage(String(error)) }) }, 1500)
    return () => { active = false; window.clearInterval(timer) }
  }, [status.state, taskId, workspace])
  useEffect(() => {
    if (status.state !== 'ready' || !workspace || !taskId) { setSelectedTask(null); setQuestions([]); setAction(null); setPreview(''); return }
    let active = true
    const load = async (): Promise<void> => {
      const [task, pendingQuestions] = await Promise.all([window.amp.getTask(workspace, taskId), window.amp.getQuestions(workspace, taskId)])
      const actionEvent = [...events].reverse().find(event => event.kind === 'action.pending')
      const actionId = actionEvent?.text.match(/[0-9a-f-]{36}/)?.[0]
      const nextAction = actionId ? await window.amp.getAction(workspace, actionId) : null
      const nextPreview = nextAction ? await window.amp.getActionPreview(workspace, nextAction.actionId) : ''
      const [versions, jobs, reports, results, observations, boards] = await Promise.all([window.amp.listArtifacts(workspace, taskId), window.amp.listPreviews(workspace, taskId), window.amp.listTestReports(workspace, taskId), window.amp.listBrowserResults(workspace, taskId), window.amp.listCuaObservations(workspace, taskId), window.amp.listPcbDeliveries(workspace, taskId)])
      if (active) {
        setSelectedTask(task); setQuestions(pendingQuestions); setAction(nextAction); setPreview(nextPreview); setArtifacts(versions); setPreviewJobs(jobs); setTestReports(reports); setBrowserResults(results); setCuaObservations(observations); setPcbDeliveries(boards)
        setPreviewSelection(current => jobs.reduce((state, job) => job.status === 'completed' && job.resultId ? archivePreview(state, { jobId: job.id, projectVersion: job.projectVersion, resultId: job.resultId }) : state, current))
      }
    }
    load().catch((error: unknown) => { if (active) setMessage(String(error)) })
    const timer = window.setInterval(() => { load().catch((error: unknown) => { if (active) setMessage(String(error)) }) }, 1500)
    return () => { active = false; window.clearInterval(timer) }
  }, [status.state, workspace, taskId, events])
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
  useEffect(() => {
    let active = true
    let updated = false
    const unsubscribe = window.amp.onHostStatus(value => { updated = true; setStatus(value) })
    window.amp.getHostStatus().then(value => { if (active && !updated) setStatus(value) }).catch((error: unknown) => { if (active) setStatus({ state: 'failed', message: String(error) }) })
    return () => { active = false; unsubscribe() }
  }, [])
  const selectedPreview = previewSelection.byVersion[previewSelection.selectedVersion]
  return <main style={{ fontFamily: 'system-ui', padding: 32 }}>
    <h1>Amp</h1>
    <p role="status">{status.state === 'starting' ? '正在连接 Host…' : status.state === 'ready' ? 'Host 已连接' : `Host 连接失败：${status.message}`}</p>
    <p>工作区：{workspace || '未选择'}</p>
    <button type="button" onClick={() => { window.amp.chooseWorkspace().then(value => { if (value) { localStorage.setItem('amp.workspace', value); localStorage.removeItem('amp.recentTaskId'); setWorkspace(value); setTaskId(''); setSelectedArtifactId(''); setArtifacts([]); setEvents([]); setLatestEvent(null) } }).catch((error: unknown) => { setMessage(String(error)) }) }}>选择工作区</button>
    <h2>任务</h2>
    <ul>{tasks.map(task => <li key={task.id}><button type="button" onClick={() => { setSelectedArtifactId(''); setTaskId(task.id); saveRecentTaskId(localStorage, task.id) }}>{task.goal} · {task.status}</button></li>)}</ul>
    <form onSubmit={(event) => { create(event).catch((error: unknown) => { setMessage(String(error)) }) }}>
      <label htmlFor="goal">目标</label>
      <input id="goal" value={goal} onChange={event => { setGoal(event.target.value) }} maxLength={10000} />
      <button type="submit" disabled={status.state !== 'ready' || submitting || !goal.trim() || !workspace}>创建任务</button>
    </form>
    {taskId && <p>Task ID: <code>{taskId}</code></p>}
    {(selectedTask?.status === 'ready' || selectedTask?.status === 'completed') && <button disabled={busy} onClick={() => { command('task.start', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}>{selectedTask.status === 'completed' ? '再次运行' : '开始任务'}</button>}
    {selectedTask && ['ready', 'running', 'waiting'].includes(selectedTask.status) && <button disabled={busy} onClick={() => { command('task.cancel', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}>取消任务</button>}
    {selectedTask?.status === 'waiting' && <section><h2>等待处理</h2>{questions.map(question => <form key={question.id} onSubmit={event => { event.preventDefault(); command('task.reply', { questionId: question.id, answer }).then(() => { setAnswer('') }).catch((error: unknown) => { setMessage(String(error)) }) }}><p>{question.text}</p><label>回复<input value={answer} onChange={event => { setAnswer(event.target.value) }} /></label><button disabled={busy || !answer.trim()}>提交回复</button></form>)}{action?.status === 'pending' && <p>等待审批：{action.target}</p>}</section>}
    {action && <section><h2>动作 {action.actionId}</h2><p>{action.target} · {action.status}</p>{action.result && <p role="status">处理结果：{action.result}</p>}<pre>{preview}</pre>{action.status === 'pending' && <><button disabled={busy} onClick={() => { command('action.approve', { actionId: action.actionId }).catch((error: unknown) => { setMessage(String(error)) }) }}>批准</button><button disabled={busy} onClick={() => { command('action.reject', { actionId: action.actionId }).catch((error: unknown) => { setMessage(String(error)) }) }}>拒绝</button></>}</section>}
    <section><h2>预览版本</h2><ul>{previewJobs.map(job => <li key={job.id}><button type="button" onClick={() => { setPreviewSelection(current => selectPreviewVersion(current, job.projectVersion)) }}>版本 {job.projectVersion} · {job.status}</button></li>)}</ul><p>当前选择：版本 {previewSelection.selectedVersion}</p>{selectedPreview && <RenderPreview key={selectedPreview.jobId} workspace={workspace} jobId={selectedPreview.jobId} />}</section>
    <section><h2>项目测试报告</h2><ul>{testReports.map(report => <li key={report.id}><button type="button" onClick={() => { setSelectedReportId(report.id) }}>变更集 {report.changeSetId} · 退出码 {report.exitCode ?? '无'}</button></li>)}</ul>{testReports.filter(report => report.id === selectedReportId).map(report => <div key={report.id}><p>报告 ID：{report.id}</p><pre>{report.failures.join('\n')}</pre><pre>{report.diff}</pre></div>)}</section>
    <section><h2>浏览器结果</h2><ul>{browserResults.map(result => <li key={result.id}><button type="button" onClick={() => { setSelectedBrowserResultId(result.id) }}>{result.resultUrl}</button></li>)}</ul>{browserResults.filter(result => result.id === selectedBrowserResultId).map(result => <div key={result.id}><p>来源：{result.sourceUrl}</p><img src={`data:image/png;base64,${result.base64}`} alt="提交结果页面快照" /></div>)}</section>
    <section><h2>窗口操作截图</h2>{cuaObservations.map(observation => <div key={observation.runId}><p>Run {observation.runId} · {observation.windowTitle}</p><img src={`data:image/png;base64,${observation.beforeBase64}`} alt="输入前窗口" />{observation.afterBase64 && <img src={`data:image/png;base64,${observation.afterBase64}`} alt="输入后窗口" />}</div>)}</section>
    <section><h2>PCB 交付</h2><ul>{pcbDeliveries.map(delivery => <li key={delivery.id}><button type="button" onClick={() => { setSelectedPcbDeliveryId(delivery.id) }}>版本 {delivery.version} · {delivery.issues.length} 个问题</button></li>)}</ul>{pcbDeliveries.filter(delivery => delivery.id === selectedPcbDeliveryId).map(delivery => <div key={delivery.id}><img src={`data:image/svg+xml;base64,${delivery.previewBase64}`} alt={`板图版本 ${delivery.version}`} /><ul>{delivery.issues.map(issue => <li key={issue.code}>{issue.code}：{issue.detail}</li>)}</ul><button type="button" onClick={() => { window.amp.openPcbProject(workspace, delivery.id).catch((error: unknown) => { setMessage(String(error)) }) }}>打开此版本工程</button></div>)}</section>
    <section><h2>成果版本</h2><ul>{artifacts.map(artifact => <li key={artifact.id}><button onClick={() => { setSelectedArtifactId(artifact.id) }}>版本 {artifact.version} · {artifact.target}</button></li>)}</ul>{artifactDetail && <><p>成果 ID：{artifactDetail.id} · 动作：{artifactDetail.actionId}</p><pre>{artifactDetail.diff}</pre><button onClick={() => { window.amp.openArtifact(workspace, artifactDetail.id).catch((error: unknown) => { setMessage(String(error)) }) }}>打开此版本文件</button></>}</section>
    {latestEvent && <p>最新事件 #{latestEvent.seq}：{latestEvent.text}</p>}
    <h2>步骤时间线</h2>
    <ol>{events.map(event => <li key={event.seq}>#{event.seq} · {event.kind} · {event.text}</li>)}</ol>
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
