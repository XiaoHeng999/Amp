import { useEffect, useState } from 'react'
import type { Resources } from './Files'
import { Empty, InlineError } from './Controls'

function Render({ workspace, jobId, zoom, secondary = false }: { workspace: string; jobId: string; zoom: number; secondary?: boolean }) {
  const [image, setImage] = useState('')
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    window.amp.getPreviewImage(workspace, jobId).then(value => {
      if (active) setImage(value)
    }).catch(() => { if (active) fail('渲染图加载失败') })
    return () => { active = false }
  }, [workspace, jobId, attempt])
  if (error) return <InlineError message={error} retry={() => { fail(''); setImage(''); retry(n => n+1) }} />
  if (!image) return <small>正在加载渲染图…</small>
  return <div className="stack">
    <div className="canvas"><img style={{ width: zoom + '%', maxWidth:'none' }} alt={secondary ? '对比版本渲染图' : '当前版本渲染图'}
      onError={() => fail('无法解码图片')} src={'data:image/png;base64,' + image} /></div>
    <button onClick={() => { window.amp.openPreviewProject(workspace, jobId).catch(() => fail('工程打开失败')) }}>打开对应工程</button>
  </div>
}

export function Studio({ session, workspace, view, open }: Resources) {
  const { previewJobs, browserResults, pcbDeliveries, cuaObservations } = session
  const { selection } = view
  const [zoom, scale] = useState(100)
  const [compare, setCompare] = useState('')
  const [error, fail] = useState('')
  const job = selection.kind === 'preview' && previewJobs.find(j => j.id === selection.id)
  const other = job && previewJobs.find(j => j.id === compare && j.id !== job.id && j.status === 'completed' && j.resultId)
  const browser = selection.kind === 'browser' && browserResults.find(b => b.id === selection.id)
  const board = selection.kind === 'board' && pcbDeliveries.find(b => b.id === selection.id)
  const observation = selection.kind === 'window' && cuaObservations.find(w => w.runId === selection.id)
  const hasMedia = previewJobs.length + browserResults.length + pcbDeliveries.length + cuaObservations.length > 0
  return <>
    {hasMedia && <div className="row">
      {previewJobs.map(j => <button key={j.id} aria-pressed={Boolean(job && j.id === job.id)} title={j.id}
        onClick={() => open({kind:'preview',id:j.id})}>版本 {j.projectVersion} · {j.status}</button>)}
      {browserResults.map(b => <button key={b.id} onClick={() => open({kind:'browser',id:b.id})}>{b.resultUrl}</button>)}
      {pcbDeliveries.map(b => <button key={b.id} onClick={() => open({kind:'board',id:b.id})}>版本 {b.version} · {b.issues.length} 个问题</button>)}
      {cuaObservations.map(w => <button key={w.runId} onClick={() => open({kind:'window',id:w.runId})}>{w.windowTitle}</button>)}
    </div>}
    {job && (job.status === 'completed' && job.resultId ? <>
      <div className="row">
        <button onClick={() => scale(Math.max(25,zoom-25))}>缩小</button><button onClick={() => scale(100)}>适应窗口</button>
        <button onClick={() => scale(Math.min(400,zoom+25))}>放大</button>{zoom}%
        <select aria-label="对比版本" value={other ? compare : ''} onChange={e => setCompare(e.target.value)}>
          <option value="">单版本</option>
          {previewJobs.filter(j => j.id !== job.id && j.status === 'completed' && j.resultId).map(j =>
            <option key={j.id} value={j.id}>对比版本 {j.projectVersion} · {j.id.slice(0,6)}</option>)}
        </select>
      </div>
      <div className={other ? 'pair' : 'stack'}>
        <Render key={job.id} workspace={workspace} jobId={job.id} zoom={zoom} />
        {other && <Render key={other.id} secondary workspace={workspace} jobId={other.id} zoom={zoom} />}
      </div>
    </> : <Empty title="预览未就绪">{job.error || job.status}</Empty>)}
    {browser && <><p>来源：{browser.sourceUrl}</p><img src={'data:image/png;base64,'+browser.base64} alt="提交结果页面快照" /></>}
    {observation && <div className="pair"><img src={'data:image/png;base64,'+observation.beforeBase64} alt="输入前窗口" />
      {observation.afterBase64 && <img src={'data:image/png;base64,'+observation.afterBase64} alt="输入后窗口" />}</div>}
    {board && <><img src={'data:image/svg+xml;base64,'+board.previewBase64} alt={'板图版本 '+board.version} />
      {board.issues.map(issue => <p key={issue.code}>{issue.code}：{issue.detail}</p>)}
      <button onClick={() => { window.amp.openPcbProject(workspace, board.id).catch(() => fail('工程打开失败')) }}>打开此版本工程</button></>}
    {error && <p role="alert">{error}</p>}
    {view.mode === 'studio' && !job && !browser && !observation && !board && !session.action && selection.kind !== 'artifact' && selection.kind !== 'report' &&
      <Empty title={hasMedia ? '选择要查看的版本' : '暂无可用预览'}><button onClick={() => open({kind:'task'})}>返回助手</button></Empty>}
  </>
}
