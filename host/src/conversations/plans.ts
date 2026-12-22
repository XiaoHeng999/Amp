import { trainingRate } from '../tools/patch-policy.js'
import { lstatSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { insertTask } from '../tasks/task-service.js'
import type { Submit } from '../../../contracts/conversation.js'
import { projectPath,evidence } from './project.js'
import type { DatabaseSync } from 'node:sqlite'
import type { PlanStep } from '../../../contracts/conversation.js'
import { validPath } from './project.js'

export function parseSteps(raw:unknown):PlanStep[] {
  if (!Array.isArray(raw) || !raw.length || raw.length>8) throw new Error('INVALID_PLAN')
  const targets=new Set<string>()
  return raw.map((entry:unknown,index)=>{
    if (typeof entry!=='object' || !entry) throw new Error('INVALID_PLAN')
    const {goal,target,after,readRoots,patchDraft,checkId,submitForApproval}=entry as Record<string,unknown>
    if (typeof goal!=='string' || !goal.trim() || goal.length>1000 || !validPath(target) ||
      targets.has(target.toLowerCase()) || typeof after!=='number' || !Number.isSafeInteger(after) ||
      after<0 || after>index) throw new Error('INVALID_PLAN')
    if (readRoots !== undefined && (!Array.isArray(readRoots) || readRoots.length > 6 ||
        !readRoots.every(validPath) || new Set(readRoots).size !== readRoots.length)) throw new Error('INVALID_PLAN')
    if (patchDraft!==undefined && typeof patchDraft!=='boolean') throw new Error('INVALID_PLAN')
    if (submitForApproval!==undefined && (typeof submitForApproval!=='boolean' || (submitForApproval && !patchDraft))) throw new Error('INVALID_PLAN')
    if (checkId!==undefined && (!patchDraft || checkId!==trainingRate.id || target!==trainingRate.target)) throw new Error('INVALID_PLAN')
    targets.add(target.toLowerCase())
    return {goal:goal.trim(),target,after,...(submitForApproval?{submitForApproval:true}:{}),...(checkId?{checkId:trainingRate.id}:{}),...(patchDraft ? {patchDraft:true} : {}),...(readRoots?.length ? { readRoots: [...readRoots] } : {})}
  })
}

function checkDirectories(workspace: string, step: PlanStep) {
  for (const root of step.readRoots ?? []) {
    const path = projectPath(workspace, root)
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error('INVALID_TARGET')
  }
}

function checkDraft(workspace:string,step:PlanStep,sources:string[]) {
  if (!step.patchDraft) return
  if (!sources.includes(step.target) && !step.readRoots?.some(root=>step.target.startsWith(root+'/'))) throw new Error('INVALID_PLAN')
  const stat=lstatSync(projectPath(workspace,step.target),{throwIfNoEntry:false})
  if (!stat?.isFile() || stat.size>32768) throw new Error('INVALID_TARGET')
}

export function savePlan(db:DatabaseSync,workspace:string,branchId:string,turnId:string,steps:PlanStep[],sources:string[]=[]) {
  const parsed = parseSteps(steps)
  for (const step of parsed) {
    checkDirectories(workspace,step)
    checkDraft(workspace,step,sources)
  }
  db.prepare(`INSERT INTO workspace_plans(turn_id,branch_id,version,steps)
    SELECT ?,?,coalesce(max(version),0)+1,? FROM workspace_plans WHERE branch_id=?`)
    .run(turnId,branchId,JSON.stringify(parsed),branchId)
  db.prepare("UPDATE turns SET status='done',outcome='plan_saved' WHERE id=?").run(turnId)
}

export function storedPlan(db:DatabaseSync,turnId:string) {
  const row=db.prepare('SELECT version,steps FROM workspace_plans WHERE turn_id=?').get(turnId)
  return row?{version:Number(row.version),steps:parseSteps(JSON.parse(String(row.steps)))}:undefined
}

export function prepareWork(db:DatabaseSync,workspace:string,request:Submit,turnId:string) {
  const {launch,branchId,conversationId}=request
  if (!launch) throw new Error('INVALID_PLAN')
  const {planId,positions}=launch
  const latest=db.prepare('SELECT turn_id FROM workspace_plans WHERE branch_id=? ORDER BY version DESC LIMIT 1').get(branchId)
  const plan=storedPlan(db,planId)
  if (!plan || latest?.turn_id!==planId) throw new Error('INVALID_PLAN')
  const sources=evidence(db,planId).map(s=>s.path)
  const assigned=db.prepare('SELECT task_id FROM plan_work WHERE plan_id=? AND position=?')
  for(const position of positions) {
    const step=plan.steps[position-1]
    if (!step || assigned.get(planId,position) || (step.after && !assigned.get(planId,step.after))) throw new Error('INVALID_PLAN')
    checkDirectories(workspace, step)
    checkDraft(workspace,step,sources)
    projectPath(workspace,step.target)
    const taskId=randomUUID()
    const goal=['计划 V'+plan.version+' · 步骤 '+position+' · '+step.goal,
      ...(step.readRoots ? ['可读文件：'+JSON.stringify(sources),
        '本步骤额外授权的只读目录（含子目录）：'+JSON.stringify(step.readRoots)] :
        ['只可读取以下项目输入文件：'+JSON.stringify(sources)]),
      (step.submitForApproval?'生成补丁并提交人工审批，禁止直接写入，目标路径：':step.patchDraft?'只生成补丁草稿，不审批、不写入，目标路径：':'只允许提交一个待审批文件提案，目标路径：')+step.target].join('\n')
    insertTask(db,workspace,taskId,'plan:'+taskId,goal)
    db.prepare('INSERT INTO plan_work VALUES(?,?,?)').run(planId,position,taskId)
    db.prepare("INSERT INTO turn_tasks VALUES(?,?,?,?,'created')").run(workspace,conversationId,turnId,taskId)
  }
  db.prepare("UPDATE turns SET status='done',outcome='tasks_created' WHERE id=?").run(turnId)
}

export function workScope(db:DatabaseSync,taskId:string) {
  const row=db.prepare('SELECT * FROM plan_work WHERE task_id=?').get(taskId)
  if (!row) return null
  const planId=String(row.plan_id)
  const step=storedPlan(db,planId)?.steps[Number(row.position)-1]
  if (!step) throw new Error('INVALID_PLAN')
  const dependency=step.after?db.prepare(`SELECT t.status FROM plan_work w JOIN tasks t ON w.task_id=t.id
    WHERE w.plan_id=? AND w.position=?`).get(planId,step.after):undefined
  return {target:step.target,...(step.submitForApproval?{submitForApproval:true}:{}),...(step.checkId?{checkId:step.checkId}:{}),patchDraft:step.patchDraft===true,readRoots:step.readRoots ?? [],inputs:evidence(db,planId).map(s=>s.path),blocked:!!step.after && dependency?.status!=='completed'}
}

// Compare complete path segments. Filesystem identity and link checks remain in readSource.
export function canReadPlanFile(scope: NonNullable<ReturnType<typeof workScope>>, path: string): boolean {
  return validPath(path) && (scope.inputs.includes(path) || scope.readRoots.some(root => path.startsWith(root + '/')))
}
