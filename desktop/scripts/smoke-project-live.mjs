// Explicit paid smoke test using an isolated profile. Only the OS picker is replaced.
import { executablePath, profileArgs } from './packaged.mjs'
import { selectWorkspace } from '../dist-electron/scripts/select-workspace.js'
import { _electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

if (!process.env.DEEPSEEK_API_KEY) throw new Error('Missing DeepSeek credential')
const root = mkdtempSync(join(tmpdir(),'amp-project-'))
const workspace = mkdtempSync(join(tmpdir(),'Amp 对话-'))
let app, page, db
async function open() {
  app = await _electron.launch({executablePath,args:profileArgs(root),env:{...process.env,AMP_DESKTOP_LIVE:'deepseek'}})
  page = await app.firstWindow()
  await page.getByText('Host 已连接').waitFor()
  if ((await page.evaluate(()=>window.amp.getHostStatus())).workspace!==workspace)
    await selectWorkspace(app,page,workspace)
}
const api = (command,args={})=>page.evaluate(({workspace,input})=>window.amp.conversation(workspace,input),
  {workspace,input:{version:1,command,...args}})
const snapshot = conversationId=>api('conversation.snapshot',{conversationId,before:null,limit:100})
const create = async title=>(await api('conversation.create',{requestId:crypto.randomUUID(),title})).conversation
async function waitFor(check,label) {
  for(let i=0;i<450;i++) {
    if(await check()) return
    await delay(100)
  }
  throw new Error('Timeout '+label)
}
const submit=async(id,text,fields={})=>{
  const {conversation:c}=await snapshot(id)
  return api('turn.submit',{requestId:crypto.randomUUID(),conversationId:id,branchId:c.branchId,expectedHead:c.headMessageId,
    revision:c.revision,intent:'chat',parts:[{kind:'text',text}],...fields})
}
const sources={'sales.csv':'region,amount\nEast,120\nWest,80\n','cost.txt':'65'}
const file=name=>join(workspace,name)
const steps=[
  {target:'sales.txt',after:0,goal:'使用 read_file 读取 sales.csv，销售金额求和。文件只含合计整数，不要单位。'},
  {target:'profit.txt',after:1,goal:'使用 read_file 分别读取 sales.csv 和 cost.txt，计算销售总额减去总成本。文件只含利润整数。'},
  {target:'summary.json',after:2,goal:'使用 read_file 分别读取 sales.csv 和 cost.txt，生成纯 JSON 对象，数值字段 sales 为总销售额、cost 为总成本、profit 为利润。不要 Markdown。'}
]
try {
  for(const [name,text] of Object.entries(sources)) writeFileSync(file(name),text)
  await open()
  db=new DatabaseSync(join(root,'amp.sqlite'),{readOnly:true})
  db.exec('PRAGMA busy_timeout=5000')
  const c=await create('区域经营核对')
  await submit(c.id,'保存计划',{intent:'plan',steps,sources:Object.keys(sources)})
  const click=name=>page.getByRole('button',{name,exact:true}).click({timeout:10000})
  await click('打开对话')
  await page.getByLabel('选择步骤 3').check({timeout:10000})
  assert.ok(await page.getByRole('button',{name:'确认创建所选任务'}).isDisabled())
  await click('补选前置步骤')
  for(const i of [1,2,3]) assert.ok(await page.getByLabel('选择步骤 '+i).isChecked())
  assert.equal(db.prepare('SELECT count(*) n FROM tasks').get().n,0)
  await click('确认创建所选任务')
  const rail=page.getByRole('complementary',{name:'项目执行'})
  const pick=name=>rail.locator('.work-list button').filter({hasText:name}).click({timeout:10000})
  await pick('summary.json')
  const guide=rail.getByLabel('下一步指导')
  await guide.fill('本任务保留草稿')
  await pick('profit.txt')
  assert.equal(await guide.inputValue(),'')
  await pick('summary.json')
  assert.equal(await guide.inputValue(),'本任务保留草稿')
  console.log('PASS dependency selection and draft isolation')
  const tasks=db.prepare('SELECT task_id FROM plan_work ORDER BY position').all()
  assert.equal(tasks.length,3)
  const action=i=>db.prepare('SELECT * FROM actions WHERE task_id=?').get(tasks[i].task_id)
  for(const t of tasks.slice(1)) await api('work.schedule',{taskId:t.task_id,enable:true})
  await pick('sales.txt')
  await click('启动此任务')
  for(const [i,step] of steps.entries()){
    await waitFor(()=>action(i)?.status==='pending','proposal '+i)
    assert.equal(action(i).target,step.target)
    assert.equal(action(i).attempt_count,0)
    assert.ok(!existsSync(file(step.target)))
    if(i<2) assert.equal(action(i+1),undefined)
    const content=Buffer.from(db.prepare('SELECT content FROM snapshots WHERE id=?').get(action(i).proposed_id).content).toString()
    if(i<2) assert.equal(content.trim(),['200','135'][i])
    else assert.deepEqual(JSON.parse(content),{sales:200,cost:65,profit:135})
    await pick(step.target)
    await rail.getByRole('button',{name:'批准并写入'}).click({timeout:15000})
    await waitFor(()=>action(i).status==='completed','completion '+i)
    assert.equal(action(i).attempt_count,1)
    assert.equal(readFileSync(file(step.target),'utf8'),content)
    console.log('PASS approved once',step.target)
  }
  for(const [name,text] of Object.entries(sources))assert.equal(readFileSync(file(name),'utf8'),text)
  assert.equal(readdirSync(workspace).length,5)
  assert.equal(db.prepare('SELECT count(*) n FROM artifacts').get().n,3)
  const reads=db.prepare("SELECT count(*) n FROM task_events WHERE kind='tool.read'").get().n
  assert.ok(reads>=5)
  const calls=db.prepare("SELECT count(*) n FROM task_events WHERE kind='model.requested'").get().n
  console.log('PASS 2 sources, 3 deliveries, verified totals',JSON.stringify({reads,calls}))
} finally {
  db?.close()
  await app?.close()
  for(const dir of [root,workspace]) rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
