import { useEffect, useMemo, useState } from 'react'
import type { HostStatus } from '../../shared/host-status'
import { mergeEvents } from '../../shared/event-feed'
import type { TaskEvent, TaskSnapshot } from '../../shared/task-types'

export function useHost() {
  const [status, setStatus] = useState<HostStatus>({ state: 'starting' })
  useEffect(() => {
    let stale = false
    const unsubscribe = window.amp.onHostStatus(value => { stale = true; setStatus(value) })
    window.amp.getHostStatus().then(value => { if (!stale) setStatus(value) })
      .catch(() => { if (!stale) setStatus({ state: 'failed', message: '无法获取连接状态' }) })
    return () => { stale = true; unsubscribe() }
  }, [])
  return status
}

interface Resource<T> { key: string; data?: T; error?: string }

// A resource has one owner. Late completions cannot update a replacement session.
function useResource<T>(key: string, read: () => Promise<T>, interval = 0) {
  const [state, set] = useState<Resource<T>>({ key: '' })
  const [revision, retry] = useState(0)
  useEffect(() => {
    if (!key) return
    let active = true
    let timer = 0
    const load = () => {
      read().then(data => { if (active) set({ key, data }) })
        .catch((error: unknown) => {
          if (active) set(current => ({ ...(key === current.key ? current : {}), key, error: String(error) }))
        }).finally(() => { if (active && interval) timer = window.setTimeout(load, interval) })
    }
    load()
    return () => { active = false; window.clearTimeout(timer) }
  }, [key, interval, revision])
  return { ...(key && state.key === key ? state : {}), retry: () => retry(n => n + 1) }
}

export function useSession(workspace: string, taskId: string, ready: boolean) {
  const api = window.amp
  const list = useResource(ready ? workspace : '', () => api.listTasks(workspace), 1500)
  const generation = useMemo(() => crypto.randomUUID(), [workspace, taskId, ready])
  const key = ready && workspace && taskId ? generation : ''
  const task = useResource(ready ? key : '', async () => {
    const value = await api.getTask(workspace, taskId)
    if (!value || value.workspace !== workspace || value.id !== taskId) throw new Error('任务不可用')
    return value
  }, 1100)
  const [feed, setFeed] = useState<{key: string; items: TaskEvent[]; error: string}>({ key: '', items: [], error: '' })
  useEffect(() => {
    if (!key) return
    let active = true
    let cursor = 0
    let timer = 0
    const poll = () => {
      api.getEvents(workspace, taskId, cursor).then(batch => {
        if (!active) return
        const next = batch.filter(event => event.taskId === taskId)
        for (const item of next) cursor = Math.max(cursor, item.seq)
        setFeed(current => {
          if (current.key === key && !next.length && !current.error) return current
          return { key, items: mergeEvents(current.key === key ? current.items : [], next), error: '' }
        })
      }).catch(() => {
        if (active) setFeed(current => ({ key, items: current.key === key ? current.items : [], error: '事件同步中断，正在重试' }))
      }).finally(() => { if (active) timer = window.setTimeout(poll, 1000) })
    }
    poll()
    return () => { active = false; window.clearTimeout(timer) }
  }, [key])
  const events = key && feed.key === key ? feed.items : []
  const listed = list.data?.find(t => t.id === taskId && t.workspace === workspace)
  const selectedTask: TaskSnapshot | undefined = task.data && listed && listed.version > task.data.version ? listed : task.data
  const version = selectedTask ? key + ':' + selectedTask.version : ''
  const review = useResource(version, async () => {
    const refs = await api.getPending(workspace, taskId)
    if (refs.taskId !== taskId || refs.taskVersion !== selectedTask?.version) throw new Error('任务已更新，正在核实')
    const questions = refs.questionIds.length ? await api.getQuestions(workspace, taskId) : []
    const id = refs.latestActionId
    const action = id ? await api.getAction(workspace, id) : null
    if (id && (!action || action.taskId !== taskId || action.actionId !== id)) throw new Error('无法核实提案')
    const pending = action?.status === 'pending' && refs.actionIds.includes(action.actionId)
    return { questions: questions.filter(q => refs.questionIds.includes(q.id)), action: action?.status === 'pending' && !pending ? null : action }
  })
  const artifacts = useResource(version, () => api.listArtifacts(workspace, taskId))
  const jobs = useResource(key, () => api.listPreviews(workspace, taskId), 3000)
  const reports = useResource(version, () => api.listTestReports(workspace, taskId))
  const browser = useResource(version, () => api.listBrowserResults(workspace, taskId))
  const windows = useResource(version, () => api.listCuaObservations(workspace, taskId))
  const boards = useResource(version, () => api.listPcbDeliveries(workspace, taskId))
  const resources = { 任务列表:list, 任务:task, 待处理操作:review, 成果:artifacts, 预览:jobs, 测试报告:reports, 浏览器:browser, 截图:windows, 工程:boards }
  const errors = Object.entries(resources).flatMap(([name,r]) => r.error ? [{ message: name + ' · ' + r.error, retry: r.retry }] : [])
  return { generation, selectedTask, tasks: list.data ?? [], events, latestEvent: events.at(-1), errors,
    syncError: feed.key === key ? feed.error : '', refresh: () => { task.retry(); list.retry() },
    questions: review.data?.questions ?? [], action: review.data?.action,
    verified: Boolean(ready && !task.error && review.data), artifacts: artifacts.data ?? [], previewJobs: jobs.data ?? [],
    testReports: reports.data ?? [], browserResults: browser.data ?? [], cuaObservations: windows.data ?? [], pcbDeliveries: boards.data ?? [] }
}

export type Session = ReturnType<typeof useSession>
