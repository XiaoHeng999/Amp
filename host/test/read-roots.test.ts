import { registerPreview } from '../src/tools/preview-tool.js'
import { createHash } from "node:crypto"
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { linkSync, symlinkSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { writeConversation } from '../src/conversations/commands.js'
import { getConversation } from '../src/conversations/store.js'
import { parseSteps, storedPlan, workScope } from '../src/conversations/plans.js'
import { parseConversationRequest } from '../src/conversations/protocol.js'
import { workItems,workPreview } from '../src/conversations/work.js'
import type { Submit } from '../../contracts/conversation.js'

const step = { goal: '查看配置', target: 'report.txt', after: 0 }
function setup(t: TestContext) {
  const workspace = mkdtempSync(join(tmpdir(), 'amp-roots-'))
  const db = openDatabase(workspace)
  t.after(() => { db.close(); rmSync(workspace, { recursive: true, force: true }) })
  mkdirSync(join(workspace, 'src/sub'), { recursive: true })
  writeFileSync(join(workspace, 'src/sub/config.txt'), 'config')
  writeFileSync(join(workspace, 'source.txt'), 'source')
  const created = writeConversation(db, workspace, { version: 1, command: 'conversation.create', requestId: 'c', title: 'test' })
  assert.ok(created.kind === 'created')
  const { id: conversationId, branchId } = created.conversation
  function submit(fields: Partial<Submit>) {
    const { revision, headMessageId } = getConversation(db, workspace, conversationId)
    const parsed = parseConversationRequest({ version: 1, command: 'turn.submit', requestId:'r'+revision,
      conversationId, branchId, revision, expectedHead: headMessageId, parts: [{ kind: 'text', text: 'test' }], ...fields })
    assert.equal(parsed.command, 'turn.submit')
    const result = writeConversation(db, workspace, parsed)
    assert.ok(result.kind === 'accepted')
    return result.accepted.turnId
  }
  return { db, workspace, submit, conversationId }
}

await test('17.06a directory grants are optional, relative and persisted per step', t => {
  const { db, workspace, submit, conversationId } = setup(t)
  for (const readRoots of [null, 'src', [''], ['.'], ['/'], ['src/..'], ['src/'], ['.git'], ['src','src'], ['C:/src']]) {
    assert.throws(() => parseSteps([{ ...step, readRoots }]), /INVALID_PLAN/)
  }
  assert.deepEqual(parseSteps([{ ...step, readRoots: [] }]), [step])
  for (const root of ['source.txt', 'missing']) {
    assert.throws(() => submit({ intent:'plan', steps:[{ ...step, readRoots:[root] }] }), /INVALID_TARGET/)
  }
  const steps = [{ ...step, readRoots: ['src'] }, { ...step, target: 'legacy.txt' }]
  const planId = submit({ intent: 'plan', steps, sources: ['source.txt'] })
  assert.deepEqual(storedPlan(db,planId)?.steps, steps)
  submit({ intent: 'execute', launch: { planId, positions: [1,2] } })
  const items = workItems(db,workspace,conversationId)
  for (const item of items) {
    const scope = workScope(db, item.taskId)
    assert.deepEqual(scope?.readRoots, item.position === 1 ? ['src'] : [])
    assert.deepEqual(scope?.inputs, ['source.txt'])
  }
  assert.equal(items.length, 2)
})

await test('17.06a a removed directory prevents launch without creating a partial task', t => {
  const { db, workspace, submit, conversationId } = setup(t)
  const planId = submit({ intent: 'plan', steps: [step, { ...step, target: 'next.txt', readRoots: ['src'] }] })
  renameSync(join(workspace, 'src'), join(workspace, 'old'))
  assert.throws(() => submit({ intent: 'execute', launch: { planId, positions: [1,2] } }), /INVALID_TARGET/)
  assert.deepEqual(workItems(db,workspace,conversationId), [])
})

import { startRun } from '../src/tasks/resume-service.js'
import { piReadTool, piProposeTool } from '../src/pi-tools.js'
import { getEvents } from '../src/tasks/task-service.js'
import { proposalCheck } from '../src/tasks/proposal-check.js'

await test('17.06b scoped directory reads preserve exact target, required inputs and sibling isolation', async t => {
  const { db, workspace, submit, conversationId } = setup(t)
  const planId = submit({ intent: 'plan', sources: ['source.txt'], steps: [
    { ...step, readRoots: ['src'] }, { ...step, target: 'other.txt' },
  ] })
  submit({ intent: 'execute', launch: { planId, positions: [1,2] } })
  const items = workItems(db,workspace,conversationId)
  const scoped = items.find(item => item.position === 1)
  const legacy = items.find(item => item.position === 2)
  assert.ok(scoped && legacy)
  const { taskId } = scoped
  const { runId } = startRun(db,workspace,taskId,'model')
  const read = piReadTool(db,workspace,taskId,runId)
  const path = 'src/sub/config.txt'
  const allowed = await read.execute('nested', {path})
  assert.deepEqual(allowed.content, [{type:'text',text:JSON.stringify({path,text:'config',endsWithNewline:false})}])
  await read.execute('explicit', {path:'source.txt'})
  for (const denied of ['src-private/config.txt','src/../source.txt','src/.env','src/key.pem','src/node_modules/a.js']) {
    await assert.rejects(read.execute('deny', {path:denied}), /OUTSIDE_PLAN/)
  }
  const gate = proposalCheck(db,taskId,runId,{target:step.target,inputs:['source.txt'],maxAttempts:1,check:()=>Promise.resolve({passed:true})})
  await assert.rejects(piReadTool(db,workspace,taskId,runId,gate).execute('gate',{path}), /NOT_A_PENDING_INPUT/)
  assert.deepEqual(gate.pendingInputs, ['source.txt'])
  const other = startRun(db,workspace,legacy.taskId,'model')
  await assert.rejects(piReadTool(db,workspace,legacy.taskId,other.runId).execute('other',{path}), /OUTSIDE_PLAN/)
  const propose = piProposeTool(db,workspace,runId,'owner')
  await assert.rejects(propose.execute('bad',{path,content:'changed'}), /OUTSIDE_PLAN/)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n, 0)
  assert.equal(getEvents(db,workspace,taskId,0)?.filter(e=>e.kind==='tool.read').length, 2)
  await propose.execute('report',{path:step.target,content:'ok'})
  assert.equal(db.prepare('SELECT target FROM actions').get()?.target, step.target)
})

await test('17.06b linked and swapped directory entries cannot expand the authorized tree', {skip:process.platform==='win32'}, async t => {
  const { db, workspace, submit, conversationId } = setup(t)
  symlinkSync('src',join(workspace,'alias'))
  assert.throws(()=>submit({intent:'plan',steps:[{...step,readRoots:['alias']}]}),/INVALID_TARGET/)
  const planId=submit({intent:'plan',steps:[{...step,readRoots:['src']}]})
  submit({intent:'execute',launch:{planId,positions:[1]}})
  const task = workItems(db,workspace,conversationId)[0]
  assert.ok(task)
  const run=startRun(db,workspace,task.taskId,'model')
  const read=piReadTool(db,workspace,task.taskId,run.runId)
  symlinkSync('../source.txt',join(workspace,'src/link'))
  linkSync(join(workspace,'source.txt'),join(workspace,'src/hard'))
  for (const path of ['src/link','src/hard']) await assert.rejects(read.execute(path,{path}),/INVALID_TARGET/)
  const pending = read.execute('swap',{path:'src/sub/config.txt'})
  renameSync(join(workspace,'src'),join(workspace,'moved'))
  symlinkSync('moved',join(workspace,'src'))
  await assert.rejects(pending, /INVALID_TARGET|INVALID_SOURCE|ENOENT/)
  await assert.rejects(read.execute('new',{path:'src/sub/config.txt'}),/INVALID_TARGET/)
  assert.equal(getEvents(db,workspace,task.taskId,0)?.filter(e=>e.kind==='tool.read').length, 0)
})

import { adaptDirectoryTool, adaptTextSearchTool } from '../src/pi-tools.js'
import { dispatcherForRun } from '../src/tools/dispatcher.js'
import { selectRunTools } from '../src/tools/selection.js'

function discovery(t: TestContext) {
  const { db, workspace, submit, conversationId } = setup(t)
  const planId = submit({ intent:'plan', steps:[{ ...step, readRoots:['src'] }] })
  submit({ intent:'execute', launch:{ planId, positions:[1] } })
  const [item] = workItems(db,workspace,conversationId)
  assert.ok(item)
  const { taskId } = item
  const { runId } = startRun(db,workspace,taskId,'model')
  const dispatcher = dispatcherForRun(db,workspace,runId)
  symlinkSync('sub', join(workspace,'src/link'))
  linkSync(join(workspace,'source.txt'), join(workspace,'src/hard'))
  for (const name of ['.env','a.pem']) writeFileSync(join(workspace,'src',name),'secret')
  return { workspace, dispatcher }
}

await test('17.07a directory pagination crosses Desktop cutoff without unsafe entries', async t => {
  const { workspace, dispatcher } = discovery(t)
  const permissions = new Set(['workspace.read'])
  dispatcher.context.currentPermissions = () => permissions
  const tool = adaptDirectoryTool(dispatcher)
  const expected = ['src/sub']
  for (let i=1000; i<1502; i++) {
    expected.push('src/'+i)
    writeFileSync(join(workspace,'src',String(i)),'')
  }
  const paths: string[] = []
  let offset: number | null = 0
  do {
    const result = await tool.execute('page',{path:'src',offset,limit:100})
    const [block] = result.content
    assert.ok(block?.type === 'text')
    const page = JSON.parse(block.text) as { items: {path:string}[]; nextOffset:number|null; truncated:boolean }
    assert.ok(page.items.length <= 100)
    paths.push(...page.items.map(i=>i.path))
    assert.equal(page.truncated, paths.length < expected.length)
    offset = page.nextOffset
    assert.equal(offset, page.truncated ? paths.length : null)
  } while (offset !== null)
  assert.deepEqual(paths, expected)
  for (const path of ['src-private','src/..','source.txt','src/link','src/sub/config.txt']) {
    await assert.rejects(async () => tool.execute('deny',{path}),/OUTSIDE_PLAN|INVALID_TARGET/)
  }
  for (const args of [{limit:101},{limit:0},{offset:-1},{offset:0.1},{other:true}]) {
    await assert.rejects(async () => tool.execute('deny',{path:'src',...args}),/INVALID_TOOL_ARGUMENT/)
  }
  const read = new Set(['workspace.read'])
  assert.ok(selectRunTools(true,undefined,read,true).names.includes('list_directory'))
  assert.deepEqual(selectRunTools(true,['file'],read,true).names,['read_file'])
  assert.deepEqual(selectRunTools(true,undefined,new Set(),true).names,[])
  const pending = tool.execute('late',{path:'src'})
  permissions.clear()
  await assert.rejects(pending,/TOOL_FORBIDDEN/)
})

await test('17.07b literal basename search is scoped, paginated and cancellable', async t => {
  const { workspace, dispatcher } = discovery(t)
  const tool = adaptDirectoryTool(dispatcher,'search_files')
  writeFileSync(join(workspace,'src/config.txt'),'secret')
  writeFileSync(join(workspace,'src/sub/other'),'config.txt')
  const page = async (query: string, offset = 0) => {
    const result = await tool.execute('search',{path:'src',query,offset,limit:1})
    const [block] = result.content
    assert.ok(block?.type === 'text')
    return JSON.parse(block.text) as unknown
  }
  assert.deepEqual(await page('config'),{items:[{path:'src/sub/config.txt',directory:false}],truncated:true,nextOffset:1})
  assert.deepEqual(await page('config',1),{items:[{path:'src/config.txt',directory:false}],truncated:false,nextOffset:null})
  for (const query of ['sub','*.txt','CONFIG','hard','.env','.pem']) {
    assert.deepEqual(await page(query),{items:[],truncated:false,nextOffset:null})
  }
  for (const query of ['', 'a/b', undefined]) await assert.rejects(page(query as string),/INVALID_TOOL_ARGUMENT/)
  await assert.rejects(async () => tool.execute('deny',{path:'src-private',query:'config'}),/OUTSIDE_PLAN/)
  const controller = new AbortController()
  const pending = tool.execute('cancel',{path:'src',query:'txt'},controller.signal)
  controller.abort()
  await assert.rejects(pending,/RUN_NOT_ACTIVE/)
})

await test('17.08b text search respects directory grants and never creates full-read evidence', async t => {
  const { dispatcher, workspace } = discovery(t)
  const {db,taskId} = dispatcher.context
  const read = new Set(['workspace.read'])
  dispatcher.context.currentPermissions = () => read
  const tool = adaptTextSearchTool(dispatcher)
  const args = {path:'src',query:'config'}
  assert.equal(tool.name,'search_text')
  assert.ok(selectRunTools(true,undefined,read,true).names.includes('search_text'))
  for (const names of [selectRunTools(true,undefined,read),selectRunTools(false,undefined,read,true),
    selectRunTools(true,['source.txt'],read,true),selectRunTools(true,[],read,true),selectRunTools(true,undefined,new Set(),true)]) {
    assert.ok(!names.names.includes('search_text'))
  }
  const [block] = (await tool.execute('find',args)).content
  assert.ok(block?.type==='text')
  assert.deepEqual(JSON.parse(block.text),{items:[{path:'src/sub/config.txt',line:1,text:'config',clipped:false}],
    scanned:1,skipped:0,truncated:false,reason:null,nextOffset:null})
  assert.equal(getEvents(db,workspace,taskId,0)?.some(e=>e.kind==='tool.read'),false)
  for (const path of ['src-private','src/..','src/link','source.txt','src/.env','src/hard']) {
    await assert.rejects(async()=>tool.execute('deny',{...args,path}),/OUTSIDE_PLAN|INVALID_TARGET/)
  }
  for (const bad of [{query:''},{query:'a\nb'},{query:'x'.repeat(129)},{limit:51},{offset:-1},{regex:true}]) {
    await assert.rejects(async()=>tool.execute('invalid',{...args,...bad}),/INVALID_TOOL_ARGUMENT/)
  }
  const controller = new AbortController()
  const cancelled = tool.execute('cancel',args,controller.signal)
  controller.abort()
  await assert.rejects(cancelled,/RUN_NOT_ACTIVE/)
  const revoked = tool.execute('revoked',args)
  read.clear()
  await assert.rejects(revoked,/TOOL_FORBIDDEN/)
})

await test('17.09a inclusive ranges preserve mixed line endings, empty lines and final bytes', async t => {
  const {workspace,dispatcher} = discovery(t)
  const {db,taskId,runId} = dispatcher.context
  const read = piReadTool(db,workspace,taskId,runId)
  const path = 'src/sub/config.txt'
  const range = async (start_line:number,end_line:number) => {
    const [block] = (await read.execute('range',{path,start_line,end_line})).content
    assert.ok(block?.type==='text')
    const data = JSON.parse(block.text) as {path:string;start_line:number;end_line:number;text:string}
    assert.equal(data.path,path)
    assert.equal(data.start_line,start_line)
    assert.equal(data.end_line,end_line)
    return data.text
  }
  writeFileSync(join(workspace,path),'甲🌳\r\n\r\nx\ry\n尾')
  assert.equal(await range(1,2),'甲🌳\r\n\r\n')
  assert.equal(await range(2,4),'\r\nx\ry\n')
  assert.equal(await range(5,5),'尾')
  for (const input of [{start_line:1},{end_line:2},{start_line:3,end_line:2},{start_line:2,end_line:6},
    {start_line:0,end_line:1},{start_line:1.5,end_line:2}]) {
    await assert.rejects(async()=>read.execute('invalid',{path,...input}),/INVALID_LINE_RANGE|INVALID_TOOL_ARGUMENT/)
  }
  writeFileSync(join(workspace,path),'one\n')
  await assert.rejects(range(2,2),/INVALID_LINE_RANGE/)
  writeFileSync(join(workspace,path),'')
  await assert.rejects(range(1,1),/INVALID_LINE_RANGE/)
})

await test('17.09b summaries and slices share the complete raw digest, including BOM and CRLF', async t => {
  const {workspace,dispatcher} = discovery(t)
  const {db,taskId,runId} = dispatcher.context
  const read = piReadTool(db,workspace,taskId,runId)
  const path = 'src/sub/config.txt'
  const readJSON = async (args:Record<string,unknown>) => {
    const [block] = (await read.execute('read',{path,...args})).content
    assert.ok(block?.type==='text')
    return JSON.parse(block.text) as unknown
  }
  for (const text of ['\uFEFF甲\r\n尾','a\nb\n','a\rb\r','']) {
    writeFileSync(join(workspace,path),text)
    const metadata = { path, digest:createHash('sha256').update(text).digest('hex'), bytes:Buffer.byteLength(text),
      total_lines:text ? 2 : 0, endsWithNewline:/[\r\n]$/.test(text) }
    assert.deepEqual(await readJSON({summary:true}),metadata)
    if (!text) continue
    const decoded = text.replace(/^\uFEFF/,'')
    assert.deepEqual(await readJSON({start_line:1,end_line:2}),{...metadata,start_line:1,end_line:2,truncated:false,text:decoded})
    assert.deepEqual(await readJSON({start_line:2,end_line:2}),{...metadata,start_line:2,end_line:2,truncated:true,
      text:decoded.slice(decoded.indexOf(text.includes('尾')?'尾':'b'))})
  }
  await assert.rejects(readJSON({summary:true,start_line:1,end_line:1}),/INVALID_TOOL_ARGUMENT/)
  await assert.rejects(readJSON({summary:'true'}),/INVALID_TOOL_ARGUMENT/)
})

await test('17.09d even a range covering every line cannot satisfy a checked input', async t => {
  const {workspace,dispatcher} = discovery(t)
  const {db,taskId,runId} = dispatcher.context
  const path = 'src/sub/config.txt'
  const gate = proposalCheck(db,taskId,runId,{target:step.target,inputs:[path],maxAttempts:1,
    check:()=>Promise.resolve({passed:true})})
  const ordinary = piReadTool(db,workspace,taskId,runId)
  const checked = piReadTool(db,workspace,taskId,runId,gate)
  for (const args of [{path,summary:true},{path,start_line:1,end_line:1}]) {
    await ordinary.execute('explore',args)
    await assert.rejects(async()=>checked.execute('checked',args),/INVALID_TOOL_ARGUMENT/)
  }
  const evidence = () => getEvents(db,workspace,taskId,0)?.filter(e=>e.kind.startsWith('tool.read')).map(e=>e.kind)
  assert.deepEqual(evidence(),['tool.read_summary','tool.read_range'])
  assert.deepEqual(gate.pendingInputs,[path])
  await assert.rejects(gate.validate(step.target,'ok'),/REQUIRED_INPUTS_MISSING/)
  await checked.execute('full',{path})
  assert.deepEqual(gate.pendingInputs,[])
  assert.deepEqual(evidence(),['tool.read_summary','tool.read_range','tool.read'])
  await gate.validate(step.target,'ok')
})

await test('17.09d partial reads enforce path and permissions before returning data', async t => {
  const {workspace,dispatcher} = discovery(t)
  const {db,taskId,runId} = dispatcher.context
  const allowed = new Set(['workspace.read'])
  const tool = piReadTool(db,workspace,taskId,runId,undefined,()=>allowed)
  for (const args of [{summary:true},{start_line:1,end_line:1}]) {
    allowed.add('workspace.read')
    for (const path of ['src-private/a','src/../source.txt','src/.env','src/link/config.txt','src/hard']) {
      await assert.rejects(async()=>tool.execute('deny',{path,...args}),/OUTSIDE_PLAN|INVALID_TARGET/)
    }
    const input = {path:'src/sub/config.txt',...args}
    const controller = new AbortController()
    const cancelled = tool.execute('cancel',input,controller.signal)
    controller.abort()
    await assert.rejects(cancelled,/RUN_NOT_ACTIVE/)
    const revoked = tool.execute('revoke',input)
    allowed.clear()
    await assert.rejects(revoked,/TOOL_FORBIDDEN/)
  }
  assert.equal(getEvents(db,workspace,taskId,0)?.some(e=>e.kind.startsWith('tool.read')),false)
})

import { registerReadFile } from '../src/tools/read-file.js'
import { registerPatch } from '../src/tools/patch-tool.js'
import { currentPatch,patchBytes } from '../src/tools/patch-store.js'
import { readFileSync } from 'node:fs'

await test('17.12d only a fresh target read can create a scoped patch, leaving approvals and files unchanged',async t=>{
  const {db,workspace,submit,conversationId}=setup(t)
  const path='src/sub/config.txt'
  const draft={...step,target:path,readRoots:['src'],patchDraft:true}
  assert.throws(()=>parseSteps([{...draft,patchDraft:'true'}]),/INVALID_PLAN/)
  assert.throws(()=>submit({intent:'plan',steps:[{...draft,target:'source.txt'}]}),/INVALID_PLAN/)
  assert.throws(()=>submit({intent:'plan',steps:[{...draft,target:'src/missing'}]}),/INVALID_TARGET/)
  const planId=submit({intent:'plan',steps:[draft]})
  submit({intent:'execute',launch:{planId,positions:[1]}})
  const task=workItems(db,workspace,conversationId)[0]
  assert.ok(task)
  const {taskId}=task
  const {runId}=startRun(db,workspace,taskId,'model')
  const dispatcher=dispatcherForRun(db,workspace,runId)
  const read=registerReadFile(dispatcher)
  const patch=registerPatch(dispatcher)
  const file=join(workspace,path)
  const content='\uFEFFbatch_size = 32\r\nlearning_rate = 0.01'
  writeFileSync(file,content)
  const digest=createHash('sha256').update(content).digest('hex')
  const input={path,base_digest:digest,old_text:'learning_rate = 0.01',new_text:'learning_rate = 0.001'}
  await assert.rejects(patch.dispatch('no-read',input),/PATCH_READ_REQUIRED/)
  await assert.rejects(patch.dispatch('sibling',{...input,path:'src/other'}),/OUTSIDE_PLAN/)
  await assert.rejects(piProposeTool(db,workspace,runId,'owner').execute('bypass',{path,content:'bad'}),/PATCH_DRAFT_ONLY/)
  assert.match((await read.dispatch('full',{path})).content,new RegExp(digest))
  writeFileSync(file,content+'!')
  await assert.rejects(patch.dispatch('stale',input),/STALE_PATCH_BASE/)
  writeFileSync(file,content)
  await assert.rejects(patch.dispatch('reuse',input),/PATCH_READ_REQUIRED/)
  await read.dispatch('range',{path,start_line:2,end_line:2})
  await assert.rejects(patch.dispatch('ambiguous',{...input,old_text:'='}),/PATCH_AMBIGUOUS/)
  assert.equal(currentPatch(dispatcher.context),null)
  const first=await patch.dispatch('good',input)
  assert.deepEqual(workItems(db,workspace,conversationId)[0]?.draft,{
    candidateId:first.details.candidateId,version:1,digest:first.details.digest,
  })
  const candidateId=first.details.candidateId
  const request={version:1,command:'work.preview',branchId:task.branchId,taskId,candidateId,draftVersion:1}
  assert.deepEqual(parseConversationRequest(request),request)
  assert.throws(()=>parseConversationRequest({...request,draftVersion:0}),/INVALID_REQUEST/)
  assert.throws(()=>workPreview(db,workspace,taskId,'other',candidateId,1),/TASK_NOT_FOUND/)
  assert.throws(()=>workPreview(db,workspace,taskId,task.branchId,candidateId,2),/STALE_CANDIDATE/)
  const preview=workPreview(db,workspace,taskId,task.branchId,candidateId,1)
  assert.equal(preview.added,1)
  assert.equal(preview.removed,1)
  assert.doesNotMatch(preview.diff,/batch_size/)
  const bytes=patchBytes(dispatcher.context,first.details.candidateId)
  assert.deepEqual(bytes.original,Buffer.from(content))
  assert.deepEqual(bytes.proposed,Buffer.from(content.replace('0.01','0.001')))
  const revision=startRun(db,workspace,taskId,'user_start',candidateId)
  const next=dispatcherForRun(db,workspace,revision.runId)
  const tool=registerPreview(next)
  await assert.rejects(registerPatch(next).dispatch('skip',input),/PATCH_PREVIEW_REQUIRED/)
  assert.throws(()=>tool.dispatch('inject',{candidateId}),/INVALID_TOOL_ARGUMENT/)
  const result=await tool.dispatch('inspect',{})
  assert.doesNotMatch(result.content,/digest|candidateId|runId/i)
  assert.deepEqual(JSON.parse(result.content),{path,version:1,diff:preview.diff,truncated:false,added:1,removed:1})
  assert.equal(readFileSync(file,'utf8'),content)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
})

import { registerPatchCheck,checkStop } from '../src/tools/patch-check-tool.js'
import { currentCheck } from '../src/tools/patch-check.js'
import { failRun,recoverInterruptedRuns } from '../src/tasks/resume-service.js'

async function checkedPlan(t:TestContext,source='batch_size = 32\nlearning_rate = 0.01\n') {
  const {db,workspace,submit,conversationId}=setup(t)
  const path='src/config.py'
  writeFileSync(join(workspace,path),source)
  const draft={...step,target:path,readRoots:['src'],patchDraft:true,checkId:'training-rate' as const}
  const planId=submit({intent:'plan',steps:[draft]})
  submit({intent:'execute',launch:{planId,positions:[1]}})
  const task=workItems(db,workspace,conversationId)[0]
  assert.ok(task)
  const {taskId}=task
  const {runId}=startRun(db,workspace,taskId,'model')
  const dispatcher=dispatcherForRun(db,workspace,runId)
  const read=await registerReadFile(dispatcher).dispatch('read',{path})
  const base_digest=createHash('sha256').update(source).digest('hex')
  assert.ok(read.content.includes(base_digest))
  const patch=registerPatch(dispatcher)
  const check=registerPatchCheck(dispatcher)
  const propose=(size:number)=>patch.dispatch('p',{path,base_digest,old_text:source,new_text:'batch_size = '+size+'\nlearning_rate = 0.001\n'})
  const run=(version:number)=>check.dispatch('c',{check_id:draft.checkId,candidate_version:version})
  return {dispatcher,check,propose,run,db,workspace,runId,taskId,conversationId}
}

await test('17.14c reject skipped, stale, arbitrary and repeated checks, retry once against original',async t=>{
  const {dispatcher,check,propose,run,db,workspace,conversationId}=await checkedPlan(t)
  assert.throws(()=>check.dispatch('x',{check_id:'training-rate',candidate_version:1,command:'bad'}),/INVALID_TOOL_ARGUMENT/)
  assert.equal((await propose(64)).terminate,false)
  await assert.rejects(propose(32),/PATCH_CHECK_REQUIRED/)
  assert.throws(()=>run(2),/STALE_CANDIDATE/)
  assert.equal((await run(1)).details.passed,false)
  assert.throws(()=>run(1),/ALREADY_CHECKED/)
  await propose(32)
  assert.equal(currentCheck(dispatcher.context),null)
  assert.equal((await run(2)).details.passed,true)
  const saved=workItems(db,workspace,conversationId)[0]?.draft
  assert.equal(saved?.version,2)
  assert.deepEqual(saved?.check,{version:1,attempt:2})
  db.prepare('UPDATE patch_checks SET check_version=0').run()
  assert.equal(workItems(db,workspace,conversationId)[0]?.draft?.check,null)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
})

await test('17.14c identical failure, exhausted budget and unavailable rule stop without approval',async t=>{
  for(const kind of ['repeat','limit','unsupported']) {
    const {dispatcher,propose,run,db,workspace,runId}=await checkedPlan(t,kind==='unsupported'?'print(1)\n':undefined)
    await propose(64)
    if(kind==='unsupported') assert.throws(()=>run(1),/CHECK_UNAVAILABLE/)
    else {
      await run(1)
      if(kind==='repeat') await assert.rejects(propose(64),/REPEATED_FAILED_PROPOSAL/)
      else { await propose(128); await run(2) }
    }
    const reason=checkStop(dispatcher)
    assert.equal(reason,kind==='repeat'?'REPEATED_FAILED_PROPOSAL':kind==='limit'?'CHECK_ATTEMPTS_EXHAUSTED':'CHECK_UNAVAILABLE')
    failRun(db,workspace,runId,reason)
    assert.equal(currentPatch(dispatcher.context),null)
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,0)
  }
})

await test('17.14e interrupted revision restores prior verified version without reusing abandoned numbers',async t=>{
  const {dispatcher,propose,run,db,workspace,taskId}=await checkedPlan(t)
  const first=await propose(32)
  const passed=(await run(1)).details
  const revise=async()=>{
    const revision=startRun(db,workspace,taskId,'user_start',first.details.candidateId)
    const next=dispatcherForRun(db,workspace,revision.runId)
    await registerPreview(next).dispatch('preview',{})
    const path=first.details.path
    await registerReadFile(next).dispatch('read',{path})
    return registerPatch(next).dispatch('revise',{path,base_digest:first.details.baseDigest,old_text:'32',new_text:'64'})
  }
  assert.equal((await revise()).details.version,2)
  assert.equal(currentCheck(dispatcher.context),null)
  recoverInterruptedRuns(db)
  assert.deepEqual(currentCheck(dispatcher.context),passed)
  assert.equal((await revise()).details.version,3)
  assert.equal(currentCheck(dispatcher.context),null)
})

import { submitPatch } from '../src/tools/actions.js'
await test('17.15a submission is bound to one current checked draft and replays the same approval',async t=>{
  const {propose,run,db,workspace,taskId,runId}=await checkedPlan(t)
  const {details:draft}=await propose(32)
  const request={taskId,approver:'owner',candidateId:draft.candidateId,version:draft.version}
  assert.throws(()=>submitPatch(db,workspace,{...request,runId}),/TASK_NOT_READY/)
  assert.throws(()=>submitPatch(db,workspace,request),/TASK_NOT_READY/)
  await run(1)
  assert.throws(()=>submitPatch(db,workspace,{...request,version:2}),/STALE_CANDIDATE/)
  assert.throws(()=>submitPatch(db,'elsewhere',request),/STALE_CANDIDATE/)
  const file=join(workspace,draft.path)
  const original=readFileSync(file)
  writeFileSync(file,'external')
  assert.throws(()=>submitPatch(db,workspace,request),/ACTION_CONFLICT/)
  writeFileSync(file,original)
  db.prepare('UPDATE patch_checks SET check_version=0').run()
  assert.throws(()=>submitPatch(db,workspace,request),/PATCH_CHECK_REQUIRED/)
  db.prepare('UPDATE patch_checks SET check_version=1').run()
  const action=submitPatch(db,workspace,request)
  assert.equal(action.status,'pending')
  assert.deepEqual(action.original.bytes,original)
  assert.equal(action.proposed.bytes?.toString(),'batch_size = 32\nlearning_rate = 0.001\n')
  assert.equal(submitPatch(db,workspace,request).id,action.id)
  assert.throws(()=>submitPatch(db,workspace,{...request,approver:'other'}),/FORBIDDEN_APPROVER/)
  assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,1)
  assert.deepEqual(readFileSync(file),original)
})

import { approveAction,authorizeApproval,claimTarget,preflightAction,recordIntent,writeApprovedAction,proposeAction } from '../src/tools/actions.js'
import { recoverActions } from '../src/tools/recover-actions.js'
await test('17.15b approval rejects changed evidence, hard links, replacement and corrupt snapshots',async t=>{
  for (const conflict of ['rule','link','replace','snapshot']) {
    const {propose,run,db,workspace,taskId,runId}=await checkedPlan(t)
    const {details:draft}=await propose(32)
    assert.throws(()=>proposeAction(db,workspace,runId,draft.path,Buffer.from('bypass'),'owner',new Date(Date.now()+60000).toISOString()),/PATCH_DRAFT_ONLY/)
    await run(1)
    const action=submitPatch(db,workspace,{taskId,approver:'owner',candidateId:draft.candidateId,version:1})
    const file=join(workspace,draft.path)
    const before=readFileSync(file)
    if(conflict==='rule') db.exec('UPDATE patch_checks SET check_version=99')
    if(conflict==='link') linkSync(file,file+'.alias')
    if(conflict==='replace') {renameSync(file,file+'.old');writeFileSync(file,before)}
    if(conflict==='snapshot') db.prepare('UPDATE snapshots SET content=? WHERE id=?').run(Buffer.from('bad'),action.proposed.id)
    assert.throws(()=>approveAction(db,workspace,action.id,'owner'),/ACTION_CONFLICT/)
    assert.deepEqual(readFileSync(file),before)
    assert.equal(db.prepare('SELECT count(*) n FROM target_locks').get()?.n,0)
  }
})
await test('17.15b external edits after intent are preserved and recovery requires verification',async t=>{
  const {propose,run,db,workspace,taskId}=await checkedPlan(t)
  const {details:draft}=await propose(32)
  await run(1)
  const action=submitPatch(db,workspace,{taskId,approver:'owner',candidateId:draft.candidateId,version:1})
  const approved=authorizeApproval(db,workspace,action.id,'owner')
  claimTarget(db,approved)
  const intent=recordIntent(db,workspace,preflightAction(db,workspace,approved))
  const file=join(workspace,draft.path)
  writeFileSync(file,'external')
  assert.throws(()=>writeApprovedAction(workspace,intent),/ACTION_CONFLICT/)
  recoverActions(db)
  assert.equal(db.prepare('SELECT status FROM actions').get()?.status,'verify')
  assert.equal(readFileSync(file,'utf8'),'external')
})

await test('17.15c1 approved bytes start at offset zero after the same descriptor was read',async t=>{
  const {propose,run,db,workspace,taskId}=await checkedPlan(t)
  const {details:draft}=await propose(32)
  await run(1)
  const action=submitPatch(db,workspace,{taskId,approver:'owner',candidateId:draft.candidateId,version:1})
  assert.equal(approveAction(db,workspace,action.id,'owner').status,'completed')
  assert.deepEqual(readFileSync(join(workspace,draft.path)),action.proposed.bytes)
  assert.equal(approveAction(db,workspace,action.id,'owner').attemptCount,1)
})

import { startHost } from '../src/server.js'
await test('17.15d paused draft HTTP submission checks branch and version and survives restart',async t=>{
  const {propose,run,db,workspace,taskId,conversationId}=await checkedPlan(t)
  const {details:draft}=await propose(32)
  await run(1)
  const branchId=workItems(db,workspace,conversationId)[0]?.branchId
  const host=await startHost({dataDir:workspace,workspaceRoot:workspace,port:0})
  try {
    const post=(fields:object)=>fetch(host.url+'/commands',{method:'POST',
      headers:{'content-type':'application/json','x-amp-workspace':workspace,'x-amp-user':'owner'},
      body:JSON.stringify({version:1,requestId:'submit',command:'task.submitPatch',taskId,branchId,
        candidateId:draft.candidateId,draftVersion:'1',...fields})})
    assert.equal((await post({branchId:'other'})).status,409)
    assert.equal((await post({draftVersion:'2'})).status,409)
    assert.equal((await post({})).status,200)
    assert.equal((await post({})).status,200)
    assert.equal(db.prepare('SELECT count(*) n FROM actions').get()?.n,1)
    assert.equal(workItems(db,workspace,conversationId)[0]?.draft,undefined)
    assert.equal(readFileSync(join(workspace,draft.path),'utf8'),'batch_size = 32\nlearning_rate = 0.01\n')
  } finally {await host.close()}
})

await test('17.18 search and bounded fragments inspect large text without full reads',async t=>{
  const {dispatcher,workspace}=discovery(t)
  const {db,taskId,runId}=dispatcher.context
  const path='src/sub/large.py'
  const read=piReadTool(db,workspace,taskId,runId)
  writeFileSync(join(workspace,path),'甲'.repeat(12000)+'\nclass Example:\n')
  const search=adaptTextSearchTool(dispatcher)
  const [found]=(await search.execute('search',{path:'src',query:'class Example'})).content
  assert.ok(found?.type==='text' && found.text.includes('"line":2'))
  const [single]=(await search.execute('file',{path,query:'class Example'})).content
  assert.ok(single?.type==='text' && single.text.includes('"line":2') && single.text.includes('"scanned":1'))
  const [part]=(await read.execute('part',{path,start_line:2,end_line:2})).content
  assert.ok(part?.type==='text' && part.text.includes('class Example:'))
  await assert.rejects(read.execute('full',{path}),/INVALID_SOURCE/)
  await assert.rejects(read.execute('large',{path,start_line:1,end_line:1}),/FRAGMENT_TOO_LARGE/)
  writeFileSync(join(workspace,path),'a'.repeat(512*1024+1))
  await assert.rejects(read.execute('summary',{path,summary:true}),/INVALID_SOURCE/)
  assert.ok(!getEvents(db,workspace,taskId,0)?.some(e=>e.kind==='tool.read'))
})
