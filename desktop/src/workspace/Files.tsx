import { TrainingMetrics } from './TrainingMetrics'
import { useEffect, useState } from 'react'
import type { ArtifactDetail } from '../../shared/task-types'
import type { Selection, View } from '../../shared/workspace-view'
import type { Session } from '../session/useSession'
import { useSnapshotText } from './useSnapshotText'
import { Compare } from './Review'
import { Empty, InlineError } from './Controls'

export interface Resources {
  session: Session
  workspace: string
  view: View
  open: (selection: Selection) => void
}

function Artifact({ id, workspace, session, view }: Omit<Resources,'open'> & {id: string}) {
  const [detail, set] = useState<ArtifactDetail | null>(null)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const taskId = session.selectedTask?.id
  useEffect(() => {
    let active = true
    window.amp.getArtifact(workspace, id).then(data => {
      if (!data || data.taskId !== taskId || data.id !== id) throw new Error('成果不存在')
      if (active) set(data)
    }).catch(() => { if (active) fail('成果读取失败') })
    return () => { active = false }
  }, [workspace, taskId, id, attempt])
  const snapshot = useSnapshotText(detail?.original.base64 ?? '',detail?.actual.base64)
  if (error) return <InlineError message={error} retry={() => { fail(''); retry(n => n+1) }} />
  if (!detail || snapshot === undefined) return <p>正在加载成果…</p>
  if (!snapshot) return <Empty title="此文件无法按 UTF-8 预览" />
  const {before,after} = snapshot
  return <section className="stack card">
    <h2>历史版本 {detail.version} · {detail.target}</h2>
    <Compare before={before} after={after} split={view.mode !== 'assistant'} missing={detail.original.kind === 'missing'}/>
    <small>成果 ID：{detail.id}</small>
    <button onClick={() => { window.amp.openArtifact(workspace, id).catch(() => fail('无法打开此版本')) }}>打开此版本文件</button>
  </section>
}

export function Files({ session, workspace, view, open }: Resources) {
  const { selection } = view
  const { artifacts, testReports } = session
  const report = selection.kind === 'report' && testReports.find(t => t.id === selection.id)
  const artifact = selection.kind === 'artifact' && artifacts.find(t => t.id === selection.id)
  return <>
    {Boolean(testReports.length || artifacts.length) && <section className="stack">
      <h3>任务资源</h3>
      <div className="row">{artifacts.map(a => <button key={a.id} aria-pressed={artifact && artifact.id === a.id || false}
        onClick={() => open({kind:'artifact', id:a.id})}>版本 {a.version} · {a.target}</button>)}
        {testReports.map(t => <button key={t.id} onClick={() => open({kind:'report', id:t.id})}>
          项目测试 · {t.exitCode === 0 ? '通过' : t.exitCode === null ? '未完成' : '失败'} · 变更集 {t.changeSetId}</button>)}</div>
    </section>}
    {artifact && <Artifact key={artifact.id} id={artifact.id} workspace={workspace} session={session} view={view} />}
    {report && <section className="stack card">
      <h2>项目测试 · {report.exitCode === null ? '结果未知' : report.exitCode === 0 ? '通过' : '失败'}</h2>
      {report.failures.length > 0 && <pre aria-label="失败摘要">{report.failures.join('\n')}</pre>}
      <TrainingMetrics stdout={report.stdout}/>
      <small>报告 ID：{report.id}</small>
      <small>退出码 {report.exitCode ?? '未知'}</small>
      <details key={report.id}><summary>查看代码变更</summary><pre>{report.diff}</pre></details>
      <details><summary>输出与错误日志</summary><pre>{report.stdout}</pre><pre>{report.stderr}</pre></details>
    </section>}
    {((selection.kind === 'report' && !report) || (selection.kind === 'artifact' && !artifact)) &&
      <Empty title="正在核实所选资源">若该版本已不可用，请重新选择。</Empty>}
  </>
}
