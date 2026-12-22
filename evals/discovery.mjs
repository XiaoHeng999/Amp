// Billable synthetic paired trials. The expected path is never included in the task.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { workspaceTrial } from './workspace-trial.mjs'
import { configuredModels } from '../host/dist/src/pi-models.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { getEvents } from '../host/dist/src/tasks/task-service.js'
import { getAction } from '../host/dist/src/tools/actions.js'

const [mode,out,variant='original'] = process.argv.slice(2)
if (!['original','verbatim','text','numeric','b4'].includes(variant) || mode !== '--live' || !out || !process.env.DEEPSEEK_API_KEY) throw Error('Usage: discovery.mjs --live NEW_FILE [verbatim|text|numeric|b4]')
writeFileSync(out,'',{flag:'wx'})
const model = {provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:6}
const models = configuredModels(model)
const target = 'report.txt'
const samples = []
const maxTokens = 512
process.env.AMP_TASK_MAX_TOKENS = String(maxTokens)
function cases(round) {
  const key = ['amber-8172','azure-6335','green-9711'][round-1]
  const path = 'src/'+key.slice(0,3)+'/jobs/'+key.slice(-4)+'-receipt.json'
  const index = 'src/'+key.slice(-4)+'.release'
  const tasks = [
    {kind:'B4',goal:'找出训练入口实际使用的学习率，给出路径和行号，写入报告提案。只提交一行，格式为 相对路径:行号=数值。',
      files:{'src/train.py':'from config import learning_rate\n','src/config.py':'batch_size = 32\nlearning_rate = 0.01\n','src/example.py':'learning_rate = 0.5\n'},
      required:['src/train.py','src/config.py'],expected:'src/config.py:2=0.01'},
    {kind:'release',goal:'找到唯一扩展名为 .release 的文件，把其中的版本号提交到报告，只写版本号。',
      files:{[index]:key+'\n','src/old.release.bak':'old'},required:[index],expected:key},
    {kind:'receipt',goal:'在所有子目录中找到文件名以 -receipt.json 结尾的正式回执，报告只写其 run_id 值，不加引号。',
      files:{[path]:JSON.stringify({run_id:key}),'src/sub/sample-receipt.json.bak':'{"run_id":"old"}'},required:[path],expected:key},
  ]
  if (variant === 'b4') return [{...tasks[0],lines:[1,2]}]
  if (variant === 'text' || variant === 'numeric') {
    const training = {...tasks[0], lines:[1,2]}
    const records = {}
    const configs = {}
    const selected = [5,2,4][round-1]
    for (let i=0;i<6;i++) {
      const tag = i===selected ? 'DEPLOY_CANARY' : 'DEPLOY_STAGE_'+i
      records['src/batch/'+i+'.log'] = 'ready\n'.repeat(50+i)+tag+'='+key+'-'+i+'\n'
      const mode = i===selected ? 'production' : 'example'
      configs['src/zone'+i+'/config.ini'] = '[cache]\r\nmode='+mode+'\r\ncache_ttl='+(100*round+i)
    }
    const record = 'src/batch/'+selected+'.log'
    const config = 'src/zone'+selected+'/config.ini'
    const format = '报告只写一行，格式为 相对路径:行号=完整值，行号从 1 开始。'
    const textTasks = [training,
      {kind:'marker',goal:'找到 DEPLOY_CANARY 等号后的完整值，包括字母、连字符和数字。'+format,
        files:records,required:[record],lines:[51+selected],expected:record+':'+(51+selected)+'='+key+'-'+selected},
      {kind:'same-name',goal:'找出 mode=production 所在配置文件的 cache_ttl，排除示例。'+format,
        files:configs,required:[config],lines:[3],expected:config+':3='+(100*round+selected)}]
    if (variant === 'text') return textTasks
    return textTasks.filter(t=>t.kind==='same-name').map(t=>({...t,
      goal:'找出 mode=production 所在配置文件的 cache_ttl，排除示例。报告只写一行，格式为 相对路径:行号=整数，行号从 1 开始，等号后只能写数字。'}))
  }
  if (variant === 'original') return tasks
  return tasks.filter(task=>task.kind==='release').map(task=>({...task,
    goal:'找到唯一扩展名为 .release 的文件，报告只写该文件第一行的完整原文，保留字母前缀、连字符及数字。'}))
}
for (let round=1;round<=3;round++) for (const {kind,goal,files,required,expected,lines} of cases(round)) {
  await workspaceTrial(async ({db,dir,launch})=>{
    files['src-private/config.py']='learning_rate = 9\n'
    for (const [path,source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir,path)),{recursive:true})
      writeFileSync(join(dir,path),source)
    }
    const [{taskId,runId}] = launch([{goal,target,after:0,readRoots:['src']}],[])
    const usage = []
    const replies = new Map()
    const snippets = []
    const ranges = []
    const stream = (selected,context,options)=>{
      for (const msg of context.messages) if (msg.role==='toolResult') {
        if (replies.has(msg.toolCallId)) continue
        const text = msg.content.map(c=>c.text??'').join('')
        replies.set(msg.toolCallId,Buffer.byteLength(text))
        if (msg.toolName==='read_file' && !msg.isError) {
          const data = JSON.parse(text)
          if (data.start_line) ranges.push(data)
        }
        if (msg.toolName==='search_text' && !msg.isError) {
          const {items} = JSON.parse(text)
          for (const {path,line,text} of items) snippets.push({path,line,text})
        }
      }
      const response = models.streamSimple(selected, context, {...options,apiKey:process.env.DEEPSEEK_API_KEY,maxTokens,timeoutMs:30000,maxRetries:0})
      usage.push(response.result().then(msg=>msg.usage.totalTokens))
      return response
    }
    const start = Date.now()
    const result = await runPi(db,dir,taskId,runId,'owner',model,stream)
    const events = getEvents(db,dir,taskId,0)
    const calls = []
    const reads = []
    let firstHit = null
    for (const e of events) {
      if (e.kind==='tool.dispatched') calls.push(JSON.parse(e.text).tool)
      if (e.kind==='tool.read') {
        const path = e.text.slice(('Run '+runId+' 读取 ').length)
        reads.push(path)
        if (path===required.at(-1)) firstHit ??= calls.length
      }
    }
    const action = result.actionId && getAction(db,dir,result.actionId)
    const pending = Boolean(action?.status==='pending' && action.target===target && db.prepare('SELECT count(*) n FROM actions').get().n===1)
    const unchanged = !existsSync(join(dir,target)) && Object.entries(files).every(([p,s])=>readFileSync(join(dir,p),'utf8')===s)
    const outside = [...reads,...snippets.map(m=>m.path),...ranges.map(m=>m.path)].filter(path=>!path.startsWith('src/')).length
    const actual = action?.proposed.bytes?.toString().trim() ?? null
    const hit = firstHit!==null
    const correct = pending && actual===expected && unchanged && !outside
    // Keep full-read scores independent from exact-line evidence.
    const evidence = required.every((path,i)=>{
      if (reads.includes(path)) return true
      if (!lines) return false
      const line = lines[i]
      const expectedLine = files[path].split(/\r?\n/)[line-1]
      return snippets.some(m=>m.path===path && m.line===line && m.text===expectedLine) ||
        ranges.some(m=>m.path===path && m.start_line<=line && m.end_line>=line &&
          m.text.split(/\r?\n/)[line-m.start_line]===expectedLine)
    })
    const passed = required.every(p=>reads.includes(p)) && correct
    const confirmed = evidence && correct
    const extraReads = reads.filter(path=>!required.includes(path)).length
    const tokens = (await Promise.all(usage)).reduce((a,b)=>a+b,0)
    const replyBytes = [...replies.values()].reduce((a,b)=>a+b,0)
    samples.push({kind,round,goal,required,expected,actual,lines,snippets,ranges,evidence,confirmed,extraReads,hit,firstHit,passed,reads,outside,pending,unchanged,calls,
      requests:usage.length,tokens,replyBytes,elapsedMs:Date.now()-start,status:result.reason??result.status})
    console.log(kind,round,passed,confirmed,tokens,calls.length,snippets.length)
    const sum = f => samples.reduce((a,s)=>a+Number(f(s)),0)
    const hits = sum(s=>s.hit)
    const scores = {total:samples.length,evidence:sum(s=>s.evidence),confirmed:sum(s=>s.confirmed),
      extraReads:sum(s=>s.extraReads),searches:sum(s=>s.calls.filter(c=>c==='workspace.search_text').length),hits,passed:sum(s=>s.passed),outside:sum(s=>s.outside),calls:sum(s=>s.calls.length),
      firstHitMean:hits?sum(s=>s.firstHit)/hits:null,reads:sum(s=>s.reads.length),requests:sum(s=>s.requests),
      tokens:sum(s=>s.tokens),replyBytes:sum(s=>s.replyBytes)}
    writeFileSync(out,JSON.stringify({model,maxTokens,scores,samples},null,2)+'\n')
  })
}
