import type { DatabaseSync } from 'node:sqlite'
import type { ModelConfig } from '../config.js'
import { runPi } from '../pi-runner.js'
import { failRun } from './resume-service.js'

export function modelQuestion(db:DatabaseSync,workspace:string,id:string) {
  return db.prepare(`SELECT 1 FROM questions q JOIN steps s ON q.step_id=s.id JOIN tasks t ON t.id=s.task_id
    JOIN plan_work p ON p.task_id=t.id WHERE t.workspace=? AND q.id=?`).get(workspace,id)!==undefined
}

// Only the first delivery can claim this run. A crash cannot cause a paid replay.
export async function resumeModel(db:DatabaseSync,workspace:string,requestId:string,model:ModelConfig,actor:string) {
  const row=db.prepare(`SELECT r.id,s.task_id FROM reply_receipts a JOIN runs r ON r.id=a.run_id
    JOIN steps s ON s.id=r.step_id JOIN plan_work p ON p.task_id=s.task_id
    WHERE a.workspace=? AND a.request_id=? AND r.status='running' AND r.model_provider IS NULL`).get(workspace,requestId)
  if (!row) return
  const id=String(row.id)
  try {await runPi(db,workspace,String(row.task_id),id,actor,model)}
  catch {
    if (db.prepare("SELECT 1 FROM runs WHERE id=? AND status='running'").get(id)) failRun(db,workspace,id,'MODEL_ERROR')
  }
}
