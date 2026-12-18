import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'

// Only the reply that started this Run can answer a repeated clarification.
// Preserve case, internal whitespace and punctuation in file names and code.
function comparable(question:string) {
  return question.trim().replace(/[?？]$/u,'').trimEnd()
}

export function answeredQuestion(db:DatabaseSync,workspace:string,runId:string,question:string) {
  // A repeated request for permission must pause even if the wording omits "confirm".
  if (/是否可以|可否|能否|移除|清空|清除|擦除|丢弃|重置|\b(remove|clear|erase|discard|reset|should i|shall i)\b/i.test(question)) return null
  if (/同意|允许|确认|授权|批准|审批|许可|删除|覆盖|执行|提交|发送|支付|发布|approve|allow|confirm|permit|authori[sz]|consent|delete|overwrite|proceed|send|publish|execute|may i|can i/i.test(question)) return null
  const row=db.prepare(`SELECT q.id,q.text,q.answer,t.id AS task_id
    FROM runs r JOIN steps s ON s.id=r.step_id JOIN tasks t ON t.id=s.task_id
    JOIN reply_receipts p ON p.run_id=r.id AND p.task_id=t.id AND p.workspace=t.workspace
    JOIN questions q ON q.id=p.question_id AND q.step_id=r.step_id
    WHERE r.id=? AND t.workspace=? AND r.status='running' AND t.status='running'
      AND q.status='consumed' AND q.answer IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM work_guidance g WHERE g.task_id=t.id
        AND g.missed=0 AND (g.applied_run=r.id OR g.applied_run IS NULL))`).get(runId,workspace)
  if (!row || !String(row.answer).trim() || comparable(String(row.text))!==comparable(question)) return null
  appendTaskEvent(db,String(row.task_id),'question.reused',`Run ${runId} 复用问题 ${String(row.id)} 的回复`)
  return {questionId:String(row.id),answer:String(row.answer)}
}
