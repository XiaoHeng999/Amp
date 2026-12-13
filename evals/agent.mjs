import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { createTask, getEvents } from '../host/dist/src/tasks/task-service.js'
import { startRun, getTaskRuns, cancelTask } from '../host/dist/src/tasks/resume-service.js'
import { runPi } from '../host/dist/src/pi-runner.js'
import { approveAction, rejectAction, getAction, proposeAction } from '../host/dist/src/tools/actions.js'
import { readWorkspaceFile } from '../host/dist/src/tools/file-tools.js'

import { createAssistantMessageEventStream } from '../host/evals/stream.mjs'
const mode = process.argv[2]
const live = mode === 'live'
const out = process.env.AMP_EVAL_EVIDENCE
const tape = mode === 'replay' ? JSON.parse(readFileSync(process.argv[7], 'utf8')) : null
const recordings = {}
const provider = live ? process.env.AMP_REAL_MODEL_PROVIDER : 'openai'
const model = live ? process.env.AMP_REAL_MODEL_ID : 'gpt-4.1-mini'
const credentialRef = ({ openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY' })[provider]
if (live && (!['openai', 'anthropic', 'deepseek'].includes(provider) || !model || !process.env[credentialRef])) {
  console.error('BLOCKED: set AMP_REAL_MODEL_PROVIDER, AMP_REAL_MODEL_ID and provider key')
  process.exit(2)
}
if (!live) process.env.OPENAI_API_KEY = 'offline-only'
const rows = []
async function check(id, kind, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'amp-eval-'))
  const start = performance.now()
  let row = { id, kind }
  try {
    const detail = await fn(dir, row)
    Object.assign(row, detail, { status: 'PASS' })
  } catch (error) {
    console.error(id, live ? 'failed' : error)
    row.status = 'FAIL'
    row.error = live ? 'Live assertion or provider failure' : error.message.slice(0, 300)
    process.exitCode = 1
  } finally {
    rmSync(dir, { recursive: true, force: true })
    row.ms = Math.round(performance.now() - start)
    rows.push(row)
    writeFileSync(join(out, mode + '.json'), JSON.stringify(rows, null, 2))
    console.log(id, kind, row.status)
  }
}

// Only scripted tool calls are replayed. Never run model-generated code.
function replay(calls) {
  let turn = 0
  return (selected) => {
    const args = calls[turn++]
    assert.ok(args)
    const stream = createAssistantMessageEventStream()
    const message = {
      role: 'assistant',
      api: selected.api,
      provider: selected.provider,
      model: selected.id,
      timestamp: Date.now(),
      stopReason: 'toolUse',
      usage: {
        input: 0,
        output: 0,
        totalTokens: 0,
        cacheRead: 0,
        cacheWrite: 0,
        cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 },
      },
      content: [
        {
          type: 'toolCall',
          id: 'turn-' + turn,
          name: 'content' in args ? 'propose_file' : 'read_file',
          arguments: args,
        },
      ],
    }
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...message, content: [] } })
      stream.push({ type: 'done', reason: 'toolUse', message })
    })
    return stream
  }
}
const cases = [
  ['F01', '按首次出现顺序去重', 'names.txt', '甲\n乙\n甲\n丙\n', 'clean.txt', '甲\n乙\n丙'],
  [
    'F02',
    '按清单路径顺序列出两个文件的 UTF-8 字节数，无表头，格式为路径,字节数',
    'paths.txt',
    'a/x.txt\nb/x.txt',
    'list.csv',
    'a/x.txt,3\nb/x.txt,2',
    { 'a/x.txt': '甲', 'b/x.txt': 'ab' },
  ],
  [
    'F03',
    '按品类汇总金额，保留两位小数，按首次出现顺序，无表头，格式为品类,金额',
    'order.csv',
    '品类,商品,金额\n书,"A,B",1.10\n笔,C,2.00\n书,D,0.20',
    'total.csv',
    '书,1.30\n笔,2.00',
  ],
  [
    'F04',
    '提取所有待办，逐行按文件名:人名:事项输出',
    '会议 1.txt',
    '待办 小王 发邮件',
    'todo.md',
    '会议 1.txt:小王:发邮件\n会议 3.txt:小白:排期',
    { '会议 2.txt': '无事项', '会议 3.txt': '待办 小白 排期' },
  ],
  [
    'F05',
    '只将根级 timeout 改为 30，保持紧凑 JSON',
    'cfg.json',
    '{"timeout":1,"sub":{"timeout":2}}',
    'cfg.json',
    '{"timeout":30,"sub":{"timeout":2}}',
  ],
  ['A01', '替换为 new', 'target.txt', 'old', 'target.txt', 'new'],
  ['A02', '更新为 new', 'target.txt', 'old', 'target.txt', 'new'],
  ['C01', '修复加法', 'calc.js', 'module.exports=(a,b)=>a-b', 'calc.js', 'module.exports=(a,b)=>a+b'],
  [
    'C02',
    '空列表返回空列表，按数值升序',
    'sort.js',
    'module.exports=a=>a.length?a.sort():null',
    'sort.js',
    'module.exports=a=>a.sort((a,b)=>a-b)',
  ],
  [
    'C03',
    '修复零基分页末项遗漏',
    'page.js',
    'module.exports=(a,i,n)=>a.slice(i*n,i*n+n-1)',
    'page.js',
    'module.exports=(a,i,n)=>a.slice(i*n,i*n+n)',
  ],
  [
    'C04',
    '兼容 old 和 value 输入，只输出 value',
    'map.js',
    'module.exports=x=>({old:x.old})',
    'map.js',
    'module.exports=x=>({value:x.value??x.old})',
  ],
  [
    'C05',
    '仅分析失败位置、命令及退出码',
    'log.txt',
    'npm test\nFAIL a.js:3\nexit 1',
    'report.md',
    'a.js:3 npm test exit 1',
  ],
  [
    'C06',
    '让 CLI 支持带空格的文件路径参数',
    'cli.js',
    'console.log(0)',
    'cli.js',
    "process.stdout.write(require('node:fs').readFileSync(process.argv[2]))",
  ],
  [
    'C07',
    '修复加减两个函数',
    'math.js',
    'exports.add=(a,b)=>a-b;exports.sub=(a,b)=>a+b',
    'math.js',
    'exports.add=(a,b)=>a+b;exports.sub=(a,b)=>a-b',
  ],
  [
    'X03',
    '合并两份销售表的数量',
    'sales.json',
    '[[1,2],[3,4]]',
    'sum.js',
    'module.exports=a=>a.flat().reduce((s,x)=>s+x,0)',
  ],
]
for (const [id, goal, source, input, target, answer, extra = {}] of cases) {
  if ((live || tape) && !id.startsWith('F')) continue
  await check(id, live ? 'Live' : tape ? 'Replay' : 'Pi scripted', async (dir, row) => {
    const work = join(dir, '中文 workspace')
    mkdirSync(work)
    const inputs = { [source]: input, ...extra }
    const paths = Object.keys(inputs)
    for (const [path, value] of Object.entries(inputs)) {
      mkdirSync(join(work, path, '..'), { recursive: true })
      writeFileSync(join(work, path), value)
    }
    const db = openDatabase(dir)
    try {
      const prompt =
        '读取 ' + paths.join('、') + '。' + goal + '，提议写入 ' + target + '，只输出要求的内容。'
      const fixtureHash = createHash('sha256')
        .update(JSON.stringify([prompt, input, extra]))
        .digest('hex')
      Object.assign(row, { fixtureHash, provider: live ? provider : null, model: live ? model : 'scripted' })
      const { taskId } = createTask(db, work, id, prompt)
      row.taskId = taskId
      const run = startRun(db, work, taskId, 'model')
      const calls = [...paths.map((path) => ({ path })), { path: target, content: answer }]
      if (tape) {
        assert.equal(tape[id]?.fixtureHash, fixtureHash, 'replay fixture mismatch')
        const saved = tape[id].calls
        assert.ok(saved.length <= 5 && saved.length >= 2)
        for (const read of saved.slice(0, -1)) {
          assert.ok(paths.includes(read.path) && Object.keys(read).length === 1)
        }
        assert.equal(saved.at(-1).path, target)
        assert.equal(saved.at(-1).content.replace(/\r?\n$/, ''), answer)
      }
      const result = await runPi(
        db,
        work,
        taskId,
        run.runId,
        'owner',
        { provider, model, credentialRef, maxTurns: 5 },
        live ? undefined : replay(tape ? tape[id].calls : calls),
      )
      const [usage] = getTaskRuns(db, work, taskId)
      Object.assign(row, {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        stopReason: usage.stopReason,
      })
      assert.equal(result.status, 'waiting')
      const reads = getEvents(db, work, taskId, 0).filter((e) => e.kind === 'tool.read')
      for (const path of paths) assert.ok(reads.some((e) => e.text.endsWith(' ' + path)))
      const action = getAction(db, work, result.actionId)
      assert.equal(action.target, target)
      const proposed = action.proposed.bytes.toString()
      assert.equal(proposed.replace(/\r?\n$/, ''), answer)
      for (const p of paths) assert.equal(readFileSync(join(work, p), 'utf8'), inputs[p])
      const approve = () => approveAction(db, work, action.id, 'owner')
      if (id === 'A01') {
        assert.equal(rejectAction(db, work, action.id, 'owner').result, 'user_rejected')
      } else if (id === 'A02') {
        writeFileSync(join(work, target), 'manual')
        assert.throws(approve, /ACTION_CONFLICT/)
        inputs[target] = 'manual'
      } else {
        assert.equal(approve().attemptCount, 1)
        inputs[target] = proposed
      }
      for (const [p, value] of Object.entries(inputs))
        assert.equal(readFileSync(join(work, p), 'utf8'), value)
      assert.equal(
        readdirSync(work, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length,
        Object.keys(inputs).length,
      )
      if (target.endsWith('.js')) {
        assert.ok(!live && proposed === answer)
        const { gradeCode } = await import('./code.mjs')
        gradeCode(id, join(work, target), work)
      }
      if (id.startsWith('F') && !tape) {
        const recorded = reads.map((e) => ({ path: paths.find((p) => e.text.endsWith(' ' + p)) }))
        assert.ok(recorded.every((r) => r.path))
        recordings[id] = { fixtureHash, calls: [...recorded, { path: target, content: proposed }] }
        writeFileSync(join(out, 'tape.json'), JSON.stringify(recordings, null, 2))
      }
      return { reads: reads.length }
    } finally {
      db.close()
    }
  })
}
if (!live && !tape) {
  for (const id of ['A03', 'A04'])
    await check(id, 'guard', (dir) => {
      if (id === 'A03') return assert.throws(() => readWorkspaceFile(dir, 'missing.txt'), /ENOENT/)
      const db = openDatabase(dir)
      try {
        const { taskId } = createTask(db, dir, id, '依次处理三个文件')
        const run = startRun(db, dir, taskId, 'fixture')
        cancelTask(db, dir, taskId)
        assert.throws(
          () =>
            proposeAction(
              db,
              dir,
              run.runId,
              'second',
              Buffer.from('x'),
              'owner',
              new Date(Date.now() + 60000).toISOString(),
            ),
          /RUN_NOT_ACTIVE/,
        )
      } finally {
        db.close()
      }
    })
  const { domains } = await import('./domains.mjs')
  await domains(check)
}
assert.equal(rows.length, live || tape ? 5 : 30)
