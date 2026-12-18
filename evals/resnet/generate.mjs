// Real, billable Amp task. Preserve proposals for review; never run the generated code here.
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { openDatabase } from '../../host/dist/src/storage/database.js'
import { createTask, getTask } from '../../host/dist/src/tasks/task-service.js'
import { executeStart } from '../../host/dist/src/tasks/execute-start.js'
import { getAction } from '../../host/dist/src/tools/actions.js'

const [base, label, previous, feedback] = process.argv.slice(2)
if (!base || !/^[a-z0-9-]+$/.test(label ?? '') || !process.env.DEEPSEEK_API_KEY) throw Error('Usage: DEEPSEEK_API_KEY=... node generate.mjs BASE LABEL')
if (feedback && !['--logs-only','--checks'].includes(feedback)) throw Error('Unknown mode')
const root=resolve(base,label)
mkdirSync(resolve(base),{recursive:true})
mkdirSync(root)
const ws=join(root,'project')
mkdirSync(ws)
writeFileSync(join(ws,'spec.md'),readFileSync(new URL('./spec.md',import.meta.url)))
const db=openDatabase(root)
let goal='先读取 spec.md，根据里面的验收要求从零编写完整的 train.py，调用 propose_file 提交可运行的文件，不要只解释。'
if (previous) {
  if (!/^[a-z0-9-]+$/.test(previous)) throw Error('Invalid previous label')
  writeFileSync(join(ws,'previous.py'),readFileSync(resolve(base,previous,'project/train.py')))
  goal='请读取 spec.md 和 previous.py，修复上次提交并 propose_file 新的完整 train.py。实测首轮输出 holdout_samples=46000 是错误的，禁止自己计算任何留出集，外部验收负责最后8000。续训报 WeightsUnpickler error: Unsupported global numpy._core.multiarray._reconstruct。只保存安全类型与 torch RNG，保持 weights_only=True、map_location=cpu，保证分段和连续训练权重一致，按轮设 shuffle 种子，启用 cudnn 确定性。已有缓存损坏或续训无检查点直接报错退出并保留原件。代码精简。'
  if (feedback === '--logs-only') {
    const log = name => readFileSync(resolve(base,previous,name),'utf8')
    const error = log('run-3.log').match(/WeightsUnpickler error: Unsupported global: GLOBAL [a-zA-Z0-9._]+/)?.[0]
    if (!error) throw Error('Unexpected fault fixture')
    const metrics = log('run-1.log').split('\n').filter(s=>s.startsWith('{')).map(s=>JSON.parse(s))
    writeFileSync(join(ws,'result.json'), JSON.stringify({first:metrics,resume:error}))
    goal='请读取 spec.md、上次提交 previous.py 和实际执行结果 result.json，自行定位不符合要求的地方并用 propose_file 提交修复后的完整 train.py。'
  }
  if (feedback === '--checks') {
    const read = name => JSON.parse(readFileSync(resolve(base,previous,name+'.json'),'utf8'))
    const rows = name => read(name).stdout.split('\n').filter(s=>s.startsWith('{')).map(s=>JSON.parse(s))
    const failures=[]
    const holdout=rows('full').find(row=>row.holdout_samples!==undefined)
    if (holdout) failures.push({check:'保留测试集末8000供外部独立验收，脚本只报告每轮前2000评估',unexpected:Number(holdout.holdout_samples)})
    if (read('corrupt').exitCode===0) failures.push({check:'缓存损坏应非零退出，保留原件',exitCode:0})
    const acc = name => Number(rows(name).find(row=>row.epoch===3).accuracy)
    if (acc('resume')!==acc('full')) failures.push({check:'固定种子，同设备分段与连续训练结果应一致',resume:acc('resume'),full:acc('full')})
    if (!failures.length) throw Error('No failures')
    writeFileSync(join(ws,'result.json'),JSON.stringify(failures))
    goal='请读取 spec.md、上次提交 previous.py 和自动验收失败清单 result.json。自行诊断并 propose_file 提交修复后的完整 train.py，精简代码，所有要求同时满足。'
  }
}
const {taskId}=createTask(db,ws,randomUUID(),goal)
const config={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:5}
process.env.AMP_DESKTOP_LIVE='deepseek'
const start=Date.now()
try {
  const result=await executeStart(db,ws,getTask(db,ws,taskId),{},'desktop-user',true,config,[])
  const run=db.prepare('SELECT model_id,input_tokens,output_tokens,stop_reason FROM runs ORDER BY rowid DESC LIMIT 1').get()
  const events=db.prepare('SELECT kind, count(*) n FROM task_events GROUP BY kind').all()
  const report={label,goal,limit:Number(process.env.AMP_TASK_MAX_TOKENS || 512),taskId,status:result.status,reason:result.reason,elapsedMs:Date.now()-start,run,events}
  if (result.actionId) {
    const a=getAction(db,ws,result.actionId)
    if (a.target!=='train.py'||a.status!=='pending'||existsSync(join(ws,a.target))) throw Error('Unexpected proposal')
    const data=a.proposed.bytes
    report.sha256=createHash('sha256').update(data).digest('hex')
    report.actionId=a.id
    writeFileSync(join(root,'proposed.py'),data)
  }
  writeFileSync(join(root,'generation.json'),JSON.stringify(report,null,2))
  console.log(report)
} finally {db.close()}
