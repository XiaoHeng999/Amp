import type { DatabaseSync } from 'node:sqlite'
import { listMemories } from './memory.js'

export function buildModelContext(db: DatabaseSync, workspace: string, runId: string): string {
  const row = db.prepare(`SELECT s.goal, s.checkpoint, s.output, t.goal AS task_goal FROM runs r
    JOIN steps s ON s.id = r.step_id JOIN tasks t ON t.id = s.task_id
    WHERE r.id = ? AND t.workspace = ?`).get(runId, workspace)
  if (!row) throw new Error('RUN_NOT_FOUND')
  const results = db.prepare(`SELECT goal, output FROM steps WHERE task_id =
    (SELECT s.task_id FROM runs r JOIN steps s ON s.id = r.step_id WHERE r.id = ?)
    AND status = 'completed' ORDER BY rowid`).all(runId)
  const artifacts = db.prepare(`SELECT a.id, a.version, a.target, a.actual_id FROM artifacts a
    WHERE a.task_id = (SELECT s.task_id FROM runs r JOIN steps s ON s.id = r.step_id WHERE r.id = ?)
    ORDER BY a.version`).all(runId)
  return [
    `任务目标：${String(row.task_goal)}`,
    `本步骤目标：${String(row.goal)}`,
    `检查点：${row.checkpoint === null ? '无' : String(row.checkpoint)}`,
    `本步骤已确认结果：${row.output === null ? '无' : String(row.output)}`,
    '已完成步骤：',
    ...results.map(result => `- ${String(result.goal)}：${String(result.output)}`),
    '已确认成果：',
    ...artifacts.map(artifact => `- 成果版本 ${String(artifact.version)}：${String(artifact.id)}；路径 ${String(artifact.target)}；内容摘要 ${String(artifact.actual_id)}`),
    '工作区记忆：',
    ...listMemories(db, workspace).map(memory => `- ${memory.id}（来源 Task ${memory.sourceTaskId}）：${memory.content}`),
  ].join('\n')
}
