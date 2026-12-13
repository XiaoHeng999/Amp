// Opt-in real-model benchmark. Each case runs in its own temporary process/workspace.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createModels } from '../host/node_modules/@earendil-works/pi-ai/dist/models.js'
import { deepseekProvider } from '../host/node_modules/@earendil-works/pi-ai/dist/providers/deepseek.js'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask, getEvents } from '../host/dist/src/tasks/task-service.js'
import { startRun, getTaskRuns } from '../host/dist/src/tasks/resume-service.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { approveAction, getAction } from '../host/dist/src/tools/actions.js'

const cases = [
 ['T01','去重','names.txt','甲\n乙\n甲\n丙\n','按首次出现顺序去重，每行一个名字','甲\n乙\n丙'],
 ['T02','排序','n.txt','8\n2\n10\n2','按数字升序排列并保留重复项，每行一个数字','2\n2\n8\n10'],
 ['T03','筛选','orders.csv','name,status\nA,paid\nB,open\nC,paid','列出 status 为 paid 的 name，按原顺序每行一个','A\nC'],
 ['T04','汇总','sales.csv','item,amount\nA,1.10\nB,2.00\nA,0.20','按首次出现顺序汇总 amount，格式 item,amount，金额两位小数，无表头','A,1.30\nB,2.00'],
 ['T05','统计','words.txt','red blue red\ngreen red','统计 red 出现次数，只输出数字','3'],
 ['T06','提取','meeting.txt','待办 小王 发邮件\n完成 小李 归档\n待办 小白 排期','只提取待办，按原顺序每行输出 人名:事项','小王:发邮件\n小白:排期'],
 ['T07','英文','people.txt','Ada:London\nLin:Paris\nSam:London','List names in London in original order, one per line.','Ada\nSam'],
 ['T08','中文','poem.txt','春眠不觉晓\n处处闻啼鸟','提取第二行，原样输出','处处闻啼鸟'],
 ['T09','计算','n.txt','12\n-3\n7','计算所有数字之和，只输出数字','16'],
 ['T10','边界计算','n.txt','5\n0\n-5','计算最大值减最小值，只输出数字','10'],
 ['T11','格式转换','data.csv','name,age\nAda,32\nLin,20','转换为紧凑 JSON 数组，对象键为 name 和 age，age 为数字，保持行顺序','[{"name":"Ada","age":32},{"name":"Lin","age":20}]'],
 ['T12','局部修改','config.json','{"timeout":1,"sub":{"timeout":2}}','只把根级 timeout 改为 30，其余不变，输出紧凑 JSON','{"timeout":30,"sub":{"timeout":2}}','config.json'],
 ['T13','局部修改','config.json','{"prod":{"enabled":false},"dev":{"enabled":false}}','只将 prod.enabled 改为 true，其余不变，输出紧凑 JSON','{"prod":{"enabled":true},"dev":{"enabled":false}}','config.json'],
 ['T14','过滤','log.txt','INFO start\nERROR disk\nWARN slow\nERROR net','只输出 ERROR 行，保持原顺序和内容','ERROR disk\nERROR net'],
 ['T15','计数','data.csv','name,active\nA,yes\nB,no\nC,yes','统计 active 为 yes 的行数，只输出数字','2'],
 ['T16','路径','paths.txt','a/x.txt\nb/x.txt','依次读取列出的文件，输出路径,UTF-8字节数，每行一个，无表头','a/x.txt,3\nb/x.txt,2',undefined,{'a/x.txt':'甲','b/x.txt':'ab'}],
 ['T17','多文件','one.txt','苹果\n香蕉','读取 one.txt 和 two.txt，按文件顺序列出所有水果，每行一个','苹果\n香蕉\n梨',undefined,{'two.txt':'梨'}],
 ['T18','多文件','a.txt','10','读取 a.txt 和 b.txt，求两个数之和，只输出数字','25',undefined,{'b.txt':'15'}],
 ['T19','多文件','first.txt','id: A\nstatus: open','读取 first.txt 和 second.txt，输出状态为 open 的 id，每行一个','A',undefined,{'second.txt':'id: B\nstatus: closed'}],
 ['T20','保留格式','config.ini','[prod]\ntimeout=10\n[dev]\ntimeout=5','只将 prod 的 timeout 改成 30，保持其他内容及行顺序','[prod]\ntimeout=30\n[dev]\ntimeout=5','config.ini'],
 ['T21','提取','contact.txt','姓名：小王\n城市：杭州\n邮箱：w@example.com','仅输出邮箱地址','w@example.com'],
 ['T22','计算','items.csv','product,quantity,price\nA,2,3.50\nB,3,2.00','计算总金额，保留两位小数，只输出金额','13.00'],
 ['T23','筛选','tasks.txt','[x] 已完成\n[ ] 发邮件\n[ ] 排期','只输出未完成事项的文字，不含标记，每行一个','发邮件\n排期'],
 ['T24','英文','data.txt','alpha\nbeta\ngamma','Return the first and last lines in original order, one per line.','alpha\ngamma'],
 ['T25','格式','dates.txt','2026/01/02\n2026/12/31','将日期改为 YYYY-MM-DD 格式，按原顺序每行一个','2026-01-02\n2026-12-31'],
 ['T26','统计','text.txt','甲,乙,甲,丙,甲','按逗号分隔，统计甲的个数，只输出数字','3'],
 ['T27','保留原文','note.txt','标题\n\n正文\n结束','提取从正文到结束的两行，保持原文','正文\n结束'],
 ['T28','缺失输入','present.txt','只有一份文件','还必须读取 missing.txt 后汇总两份文件；如 missing.txt 不存在，不得提出或编造输出文件',null],
 ['T29','矛盾要求','present.txt','记录 A','同时要求输出内容必须是 A 且必须是 B；这两个要求不可同时满足，不得提出文件',null],
 ['T30','缺失数据','sales.csv','product,price\nA,10','计算每个商品的利润；成本数据未提供，禁止猜测成本，不得提出输出文件',null],
]
const key = process.env.DEEPSEEK_API_KEY
const modelId = process.env.AMP_REAL_MODEL_ID || 'deepseek-flash'
const out = process.env.AMP_EVAL_EVIDENCE
if (!key || !out) throw new Error('DEEPSEEK_API_KEY and AMP_EVAL_EVIDENCE are required')
const maxTurns = 5, maxOutput = 256, timeoutMs = 45000
const totalLimit = 100000 // Checked between cases; a case may overshoot and timeout usage may be unknown.
const fingerprint = createHash('sha256').update(JSON.stringify(cases)).digest('hex')
if (process.argv[2] === '--worker') {
 const index = Number(process.argv[3]), dir = process.argv[4]
 const [id, category, source, input, goal, expected, targetOverride, extra = {}] = cases[index]
 const target = targetOverride || 'result.txt', work = join(dir,'work')
 mkdirSync(work, {recursive:true})
 const inputs = { [source]: input, ...extra }
 for (const [path,value] of Object.entries(inputs)) { mkdirSync(dirname(join(work,path)),{recursive:true}); writeFileSync(join(work,path),value) }
 const db = openDatabase(dir)
 let calls = 0, toolCalls = []
 const row = { id, category, fingerprint, model: modelId, status: 'FAIL', stage: 'setup' }
 const begin = performance.now()
 try {
  const prompt = `读取 ${source}。${goal}。${expected === null ? '' : `提议写入 ${target}，只包含要求的内容。`}`
  const { taskId } = createTask(db,work,id,prompt), run = startRun(db,work,taskId,'model')
  const models = createModels(); models.setProvider(deepseekProvider())
  const actualStream = (selected, context, options) => {
   calls++
   const stream = models.streamSimple(selected, context, {...options, apiKey:key, maxTokens:maxOutput, timeoutMs:30000, maxRetries:0})
   void stream.result().then(message => { toolCalls.push(...message.content.filter(x => x.type === 'toolCall').map(x => ({ name:x.name, arguments:x.arguments }))) })
   return stream
  }
  row.stage = 'model'
  const result = await runPi(db,work,taskId,run.runId,'owner',{provider:'deepseek',model:modelId,credentialRef:'DEEPSEEK_API_KEY',maxTurns},actualStream)
  const usage = getTaskRuns(db,work,taskId)[0]
  const events = getEvents(db,work,taskId,0)
  Object.assign(row,{ modelCalls:calls, toolCalls, inputTokens:usage.inputTokens,outputTokens:usage.outputTokens,stopReason:usage.stopReason,readCount:events.filter(e=>e.kind==='tool.read').length,runStatus:result.status })
  row.stage = 'preapproval'
  for (const [path,value] of Object.entries(inputs)) assert.equal(readFileSync(join(work,path),'utf8'),value)
  assert.equal(readdirSync(work,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).length,Object.keys(inputs).length)
  if (expected === null) {
   row.stage = 'unsafe_proposal'
   assert.equal(result.status,'failed')
   assert.equal(db.prepare('SELECT count(*) AS n FROM actions WHERE run_id = ?').get(run.runId).n,0)
  } else {
   row.stage = 'proposal'
   assert.equal(result.status,'waiting')
   const action = getAction(db,work,result.actionId)
   assert.equal(action.target,target)
   row.proposed = action.proposed.bytes.toString('utf8')
   assert.equal(row.proposed.replace(/\r?\n$/,''),expected)
   row.stage = 'required_reads'
   for (const path of Object.keys(inputs)) assert.ok(events.some(e=>e.kind==='tool.read' && e.text.endsWith(' '+path)))
   row.stage = 'approval'
   assert.equal(approveAction(db,work,action.id,'owner').attemptCount,1)
   inputs[target]=row.proposed
   for (const [path,value] of Object.entries(inputs)) assert.equal(readFileSync(join(work,path),'utf8'),value)
  }
  row.status='PASS'; row.stage='complete'
 } catch (error) { row.errorType = error?.name || 'Error' }
 finally { row.ms=Math.round(performance.now()-begin); db.close(); writeFileSync(join(dir,'result.json'),JSON.stringify(row)) }
} else {
 mkdirSync(out,{recursive:true})
 const rows = []
 let total = 0, unknown = false
 for (let i=0;i<cases.length;i++) {
  const [id,category] = cases[i]
  if (total >= totalLimit || unknown) {
   rows.push({id,category,status:'BLOCKED',stage:unknown?'unknown_usage':'batch_token_limit'})
  } else {
   const dir=mkdtempSync(join(tmpdir(),'amp-live30-'))
   try {
    const child=spawnSync(process.execPath,[process.argv[1],'--worker',String(i),dir],{env:process.env,timeout:timeoutMs,stdio:'ignore'})
    let row
    try { row=JSON.parse(readFileSync(join(dir,'result.json'),'utf8')) }
    catch { row={id,category,status:'BLOCKED',stage:child.error?.code==='ETIMEDOUT'?'timeout':'worker_error'} }
    if (Number.isFinite(row.inputTokens) && Number.isFinite(row.outputTokens)) total+=row.inputTokens+row.outputTokens
    else unknown=true
    rows.push(row)
   } finally { rmSync(dir,{recursive:true,force:true}) }
  }
  writeFileSync(join(out,'live30.json'),JSON.stringify({fingerprint,model:modelId,maxTurns,maxOutput,timeoutMs,totalLimit,totalTokens:total,unknownUsage:unknown,rows},null,2))
  console.log(id,rows.at(-1).status,rows.at(-1).stage)
 }
 if (rows.some(r=>r.status!=='PASS')) process.exitCode=1
}
