import {Checkpoints} from './workspace/Checkpoints'
import { Chat } from './workspace/Chat'
import { taskTitle } from './workspace/titles'
import { Icon } from './workspace/Icon'
import { storage, preferredMode, preference } from './workspace/preferences'
import { Timeline, Review } from './workspace/Review'
import { useCommands } from './session/useCommands'
import { Composer, Navigator, type Drafts } from './workspace/Composer'
import './styles/base.css'
import React, { useState } from 'react'
import { useHost, useSession } from './session/useSession'
import { Files } from './workspace/Files'
import { readRecentTaskId, saveRecentTaskId } from '../shared/recent-task'
import { Shell } from './workspace/Shell'
import { Badge, Empty, InlineError } from './workspace/Controls'
import { reduceView, type Selection } from '../shared/workspace-view'
import { Studio } from './workspace/Studio'

function App(): React.JSX.Element {
  const status = useHost()
  const drafts = React.useRef<Drafts>(new Map()).current
  const [workspace, setWorkspace] = useState(() => storage.getItem('amp.workspace') ?? '')
  const [taskId, setTaskId] = useState(() => readRecentTaskId(storage) ?? '')
  const [message, setMessage] = useState('')
  const [creating, setCreating] = useState<Set<string>>(() => new Set())
  const [view, dispatch] = React.useReducer(reduceView, { mode: preferredMode(workspace,taskId), selection: { kind: 'task' } })
  const needsAccess = Boolean(workspace && status.state === 'ready' && status.workspace !== workspace)
  const session = useSession(workspace, taskId, status.state === 'ready' && !needsAccess)
  const { tasks, selectedTask, questions, action, events, errors } = session
  const sessionKey = JSON.stringify([workspace, taskId])
  const { command, busy, changing, cancelling, failure, progress, verify } = useCommands(workspace, taskId, session)
  React.useEffect(() => { preference(sessionKey,view.mode) }, [sessionKey,view.mode])
  const startOnce = React.useRef<{workspace:string; id:string} | null>(null)
  React.useEffect(() => {
    const pending = startOnce.current
    if (!pending) return
    if (pending.workspace !== workspace || pending.id !== taskId || status.state !== 'ready' || needsAccess) {
      startOnce.current = null
      return
    }
    if (!selectedTask) return
    startOnce.current = null
    if (selectedTask.status === 'ready') {
      void command('task.start', {taskId}).catch(() => setMessage('任务已创建，请核对启动状态。'))
    }
  }, [workspace, taskId, selectedTask, status.state, needsAccess, command])
  const select = (id: string, root = workspace) => {
    startOnce.current = null
    setMessage('')
    dispatch({mode:preferredMode(root,id)})
    dispatch({clear: true})
    setTaskId(id)
    if (id) saveRecentTaskId(storage, id)
    else storage.setItem('amp.recentTaskId','')
  }
  const choose = () => {
    window.amp.chooseWorkspace().then(value => {
      if (!value) return
      if (value === workspace) { setMessage(''); session.refresh(); return }
      storage.setItem('amp.workspace', value)
      setWorkspace(value)
      select('',value)
    }).catch((error: unknown) => {
      const detail = String(error)
      if (/ENOENT|ENOTDIR/.test(detail)) setMessage('找不到工作区，请确认磁盘已连接，再重新选择文件夹。')
      else if (/EPERM|EACCES/.test(detail)) setMessage('没有访问权限，请检查文件夹权限或选择其他工作区。')
      else setMessage('打开工作区失败，请检查 Host 连接后重新选择文件夹。')
    })
  }
  const active = React.useRef(session.generation)
  active.current = session.generation
  const create = async (goal: string, startNow: boolean) => {
    setCreating(old => new Set(old).add(workspace))
    setMessage('')
    try {
      const result = await window.amp.createTask(workspace, goal, crypto.randomUUID())
      if (active.current === session.generation) {
        select(result.taskId)
        if (startNow) startOnce.current = {workspace, id:result.taskId}
      }
      return true
    } catch (error) { if (active.current === session.generation) setMessage(String(error)); return false }
    finally { setCreating(old => { const next = new Set(old); next.delete(workspace); return next }) }
  }
  const inspect = (open: Selection) => {
    dispatch({open})
    requestAnimationFrame(() => document.querySelector<HTMLElement>('main')?.focus())
  }
  const timeline = <Timeline key={'timeline:' + sessionKey} events={events} />
  return <Shell workspace={workspace} scope={sessionKey + JSON.stringify(view.selection)} mode={view.mode} change={mode => dispatch({mode})} connection={
    <p data-connection={status.state} className="host" role="status">{status.state === 'starting' ? '正在连接 Host…' : status.state === 'ready' ? 'Host 已连接' : `Host 连接失败：${status.message}`}</p>
  } navigation={<Navigator key={workspace} workspace={workspace} choose={choose} tasks={tasks} active={taskId} select={select} />} inspector={<>
    <h2>任务详情</h2>
    {selectedTask ? <><Badge status={selectedTask.status} /><p>{taskTitle(selectedTask.goal)}</p></> : <small>尚未选择任务</small>}
    {action && <><h3>本次操作</h3><p>{action.target}</p><small>已尝试写入 {action.attemptCount} 次</small></>}
    {view.mode === 'studio' && timeline}
  </>}>
    {workspace && !needsAccess && status.state === "ready" && <Chat key={'chat:' + workspace} workspace={workspace} taskId={selectedTask?.id ?? ''} layout={view.mode}
      changeLayout={mode=>dispatch({mode})} openWork={(task,artifact)=>{
        select(task)
        if (artifact) inspect({kind:'artifact',id:artifact})
      }}/>}
    {needsAccess && <div className="card stack" role="status">
      <h2>请重新确认工作区</h2>
      <p>请检查磁盘是否已连接，然后选择原文件夹以恢复任务和审批记录。</p>
      <small>{workspace}</small>
      <button className="primary" onClick={choose}><Icon name="folder" />重新选择目录</button>
    </div>}
    {verify && <div role="alert" className="row">操作结果尚未确认<button onClick={verify}>重新核实状态</button></div>}
    {progress && <p className="progress" role="status"><Icon name="spinner" />{progress}</p>}
    {failure && <p role="alert">{failure}</p>}
    {errors.map((e,i) => <InlineError key={i} {...e} />)}
    {!needsAccess && !taskId && <div className="welcome"><span aria-hidden="true">{workspace ? '✨' : '👋'}</span><Empty title={workspace ? '从一个目标开始' : '选择工作区开始创作'}>在这里查看任务进度、审阅提案和管理成果。</Empty></div>}
    {selectedTask && <div aria-live="polite" className="row"><Badge status={selectedTask.status} /><h1>{taskTitle(selectedTask.goal)}</h1></div>}
    <div className="row">
    {taskId && <details><summary>任务 ID</summary><code>{taskId}</code></details>}
    {(selectedTask?.status === 'ready' || selectedTask?.status === 'completed') && <button className="primary" disabled={busy} onClick={() => { command('task.start', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}><Icon name="play" />{selectedTask.status === 'completed' ? '再次运行' : '开始任务'}</button>}
    {selectedTask && action?.status!=='verify' && action?.status!=='intent' && ['ready', 'running', 'waiting'].includes(selectedTask.status) && <button className="danger" disabled={changing} onClick={() => { command('task.cancel', { taskId }).catch((error: unknown) => { setMessage(String(error)) }) }}><Icon name={cancelling ? 'spinner' : 'stop'} />{cancelling ? '正在取消…' : '取消任务'}</button>}
    </div>
    {selectedTask?.status === 'waiting' && questions.map(q => <section key={q.id} className="stack"><h2>{q.text}</h2>
      <Composer drafts={drafts} scope={sessionKey + q.id} reply disabled={busy} submit={async answer => {
        return command('task.reply', {questionId:q.id, answer})
      }} /></section>)}
    {session.syncError && <p role="alert">{session.syncError}</p>}
    {action && (view.selection.kind === 'task' ?
      <Review key={action.actionId} action={action} mode={view.mode} disabled={busy || !session.verified}
        inspect={() => dispatch({mode:'workbench'})} respond={choice => {
          command(choice, { actionId: action.actionId }).catch(console.error)
        }} /> : action.status === 'pending' && <button onClick={() => dispatch({clear:true})}>返回待审批提案</button>)}
    {view.selection.kind !== 'task' && action?.status !== 'pending' && <button onClick={() => dispatch({clear:true})}>返回当前任务</button>}
    {taskId && <Checkpoints available={!!session.artifacts.length} key={'checkpoints:' + sessionKey} workspace={workspace} taskId={taskId} refresh={session.refresh}/>}
    <Files session={session} view={view} workspace={workspace} open={inspect} />
    <Studio key={'studio:' + sessionKey} session={session} view={view} workspace={workspace} open={inspect} />
    {taskId && (view.mode === 'assistant' ? timeline : view.mode === 'workbench' ?
      <details key={'events:' + sessionKey}><summary>执行记录 · {events.length}</summary>{timeline}</details> : null)}
    {message && <p role="alert">{message}</p>}
    {needsAccess ? null : !workspace ? <button className="primary" disabled={status.state !== 'ready'} onClick={choose}><Icon name="folder" />打开项目目录</button> :
      <Composer key={'composer:' + workspace} scope={workspace} drafts={drafts} submit={create} disabled={status.state !== 'ready' || creating.has(workspace)} />}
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
