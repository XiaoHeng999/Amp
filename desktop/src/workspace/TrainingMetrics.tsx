import { memo } from 'react'

interface Epoch { epoch:number; loss:number; accuracy:number; seconds:number }

function readEpochs(stdout:string) {
  const rows:Epoch[] = []
  for (const line of stdout.split('\n')) {
    if (line.length > 2048 || !line.startsWith('{')) continue
    try {
      const row = JSON.parse(line) as Epoch
      if (Number.isSafeInteger(row.epoch) && row.epoch > 0 && Number.isFinite(row.loss)
        && Number.isFinite(row.accuracy) && row.accuracy >= 0 && row.accuracy <= 1
        && Number.isFinite(row.seconds) && row.seconds >= 0) rows.push(row)
    } catch { /* Other output remains available in the raw log. */ }
  }
  return rows
}

export const TrainingMetrics = memo(function TrainingMetrics({stdout}:{stdout:string}) {
  const rows = readEpochs(stdout)
  const last = rows.at(-1)
  if (!last) return null
  return <section className="metrics">
    <h3>第 {last.epoch} 轮准确率 · {(last.accuracy * 100).toFixed(2)}%</h3>
    <small>来自训练日志 · {rows.length > 10 ? '仅展示最近 10 轮' : '每轮评估结果'}</small>
    <table aria-label="训练指标">
      <thead><tr><th>轮次</th><th>损失</th><th>准确率</th><th>秒</th></tr></thead>
      <tbody>{rows.slice(-10).map((r,i) => <tr key={i}>
        <td>{r.epoch}</td><td>{r.loss.toFixed(4)}</td>
        <td>{(r.accuracy * 100).toFixed(2)}%</td><td>{r.seconds.toFixed(2)}</td>
      </tr>)}</tbody>
    </table>
  </section>
})
