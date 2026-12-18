import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface Memory { id: string; workspace: string; sourceTaskId: string; content: string; createdAt: string }

export function saveMemory(db: DatabaseSync, workspace: string, sourceTaskId: string, content: string): Memory {
  if (!content.trim()) throw new Error('INVALID_MEMORY')
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ? AND workspace = ?').get(sourceTaskId, workspace)) throw new Error('TASK_NOT_FOUND')
  const memory = { id: randomUUID(), workspace, sourceTaskId, content, createdAt: new Date().toISOString() }
  db.prepare('INSERT INTO memories (id, workspace, source_task_id, content, created_at) VALUES (?, ?, ?, ?, ?)').run(memory.id, workspace, sourceTaskId, content, memory.createdAt)
  return memory
}

export function getMemory(db: DatabaseSync, workspace: string, id: string): Memory | null {
  const row = db.prepare('SELECT * FROM memories WHERE id = ? AND workspace = ? AND deleted_at IS NULL').get(id, workspace)
  return row ? { id, workspace, sourceTaskId: String(row.source_task_id), content: String(row.content), createdAt: String(row.created_at) } : null
}

export function listMemories(db: DatabaseSync, workspace: string): Memory[] {
  return db.prepare('SELECT id, source_task_id, content, created_at FROM memories WHERE workspace = ? AND deleted_at IS NULL ORDER BY created_at, rowid').all(workspace).map(row => ({
    id: String(row.id), workspace, sourceTaskId: String(row.source_task_id), content: String(row.content), createdAt: String(row.created_at),
  }))
}

export function deleteMemory(db: DatabaseSync, workspace: string, id: string): boolean {
  const result = db.prepare('UPDATE memories SET deleted_at = ? WHERE id = ? AND workspace = ? AND deleted_at IS NULL').run(new Date().toISOString(), id, workspace)
  return Number(result.changes) === 1
}

// Bound optional recall only. Task goals, checkpoints and explicit answers are separate.
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const generic = new Set(['任务','项目','生成','文件','一个','使用','完成','请帮','the','and','for','with','file'])
export function memoryLines(db:DatabaseSync,workspace:string,taskId:string,goal:string):string[] {
  const terms=new Set<string>()
  for (const {segment,isWordLike} of segmenter.segment(goal.toLowerCase())) {
    if (isWordLike && segment.length>=2 && !generic.has(segment)) terms.add(segment)
    if (terms.size===32) break
  }
  // Only ASCII identifiers become GLOB patterns. Chinese text may border them directly.
  const patterns=[...terms].map(term=>/^[a-z0-9_]+$/.test(term)
    ? '*[^a-z0-9_]'+term+'[^a-z0-9_]*' : term)
  const candidates=db.prepare(`WITH ranked AS (
    SELECT m.id,m.content,m.source_task_id,m.rowid AS seq,m.source_task_id=? AS own,
      (SELECT count(*) FROM json_each(?) term
        WHERE CASE WHEN substr(term.value,1,1)='*'
          THEN (' ' || lower(m.content) || ' ' || lower(t.goal) || ' ') GLOB term.value
          ELSE instr(lower(m.content),term.value)>0 OR instr(lower(t.goal),term.value)>0
        END) AS score
    FROM memories m JOIN tasks t ON t.id=m.source_task_id AND t.workspace=m.workspace
    WHERE m.workspace=? AND m.deleted_at IS NULL AND length(CAST(m.content AS BLOB))<=4096
  )
  SELECT * FROM ranked WHERE own OR score>0 ORDER BY own DESC,score DESC,seq DESC`)
    .iterate(taskId,JSON.stringify(patterns),workspace)
  const seen=new Set<string>()
  const lines:string[]=[]
  let remaining=4096
  for (const row of candidates) {
    const content=String(row.content)
    if (seen.has(content)) continue
    const line=`- ${String(row.id)}（来源 Task ${String(row.source_task_id)}）：${content}`
    const bytes=Buffer.byteLength(line)+1
    if (bytes>remaining) continue
    remaining-=bytes
    lines.push(line)
    seen.add(content)
    if (lines.length===8) break
  }
  return lines
}
