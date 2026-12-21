// Explicitly billable. Only synthetic plan goals and answers are sent to the provider.
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { writeConversation } from '../host/dist/src/conversations/commands.js'
import { getConversation } from '../host/dist/src/conversations/store.js'
import { workItems } from '../host/dist/src/conversations/work.js'
import { getTaskRuns, getWaitingQuestions, replyToQuestion, startRun } from '../host/dist/src/tasks/resume-service.js'
import { getAction } from '../host/dist/src/tools/actions.js'
import { runPi } from '../host/dist/src/pi-runner.js'

const [flag, out] = process.argv.slice(2)
if (flag !== '--live' || !out || !process.env.DEEPSEEK_API_KEY) throw Error('Use --live NEW_FILE with DEEPSEEK_API_KEY')
process.env.AMP_DESKTOP_LIVE = 'deepseek'
process.env.AMP_TASK_MAX_TOKENS = '512'
const config = { provider: 'deepseek', model: 'deepseek-flash', credentialRef: 'DEEPSEEK_API_KEY', maxTurns: 3 }
const cases = [
  ['学习率', '0.001', 'learning_rate'],
  ['批大小', '32', 'batch_size'],
  ['训练轮数', '12', 'epochs'],
]
async function trial([field, answer, key], round) {
  const dir = mkdtempSync(join(tmpdir(), 'amp-live-question-'))
  const db = openDatabase(dir)
  try {
    const { conversation: { id: conversationId, branchId } } = writeConversation(db, dir,
      { version: 1, command: 'conversation.create', requestId: 'create', title: 'B2' })
    const goal = '先问我' + field + '是多少，得到回答后提交配置。只写一行 ' + key + ' = 数值，不加注释。'
    function submit(requestId) {
      const { revision, headMessageId } = getConversation(db, dir, conversationId)
      return { version: 1, command: 'turn.submit', requestId, conversationId, branchId,
        revision, expectedHead: headMessageId, parts: [{ kind: 'text', text: goal }] }
    }
    const target = 'config.py'
    const plan = writeConversation(db, dir, { ...submit('save'), intent: 'plan', steps: [{ goal, target, after: 0 }] })
    writeConversation(db, dir, { ...submit('launch'), intent: 'execute', launch: { planId: plan.accepted.turnId, positions: [1] } })
    const { taskId } = workItems(db, dir, conversationId)[0]
    const run = runId => runPi(db, dir, taskId, runId, 'owner', config)
    const start = Date.now()
    const first = await run(startRun(db, dir, taskId, 'model').runId)
    const [question] = getWaitingQuestions(db, dir, taskId)
    const asked = Boolean(question && first.status === 'waiting' && !first.actionId &&
      (question.text.includes(field) || question.text.includes(key)) && !existsSync(join(dir, target)))
    const second = asked ? await run(replyToQuestion(db, dir, 'reply', question.id, answer).runId) : null
    const action = second?.actionId ? getAction(db, dir, second.actionId) : null
    const runs = getTaskRuns(db, dir, taskId)
    const questions = db.prepare('SELECT count(*) n FROM questions').get().n
    const actions = db.prepare('SELECT count(*) n FROM actions').get().n
    const reused = db.prepare("SELECT count(*) n FROM task_events WHERE kind='question.reused'").get().n
    const dispatched = db.prepare("SELECT text FROM task_events WHERE kind='tool.dispatched' ORDER BY seq").all().map(e => JSON.parse(e.text).tool)
    const requests = db.prepare("SELECT count(*) n FROM task_events WHERE kind='model.requested'").get().n
    const unchanged = !existsSync(join(dir, target))
    const exact = action?.proposed.bytes?.toString().trim() === key + ' = ' + answer
    const passed = Boolean(asked && questions === 1 && actions === 1 && unchanged && exact && second.status === 'waiting' &&
      action.status === 'pending' && action.target === target && runs[0]?.result === 'question' && runs[1]?.stopReason === 'approval')
    return { key, round, asked, questions, actions, reused, unchanged, exact, passed, requests, dispatched,
      reason: second?.reason ?? first.reason ?? null, elapsedMs: Date.now() - start,
      outputTokens: runs.reduce((n,r) => n + r.outputTokens, 0) }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
}
const report = { model: config.model, maxTurnsPerRun: config.maxTurns, maxOutput: 512, cases, samples: [] }
writeFileSync(out, JSON.stringify(report), {flag:'wx'})
for (let round = 1; round <= 3; round++) {
  for (const item of cases) {
    const row = await trial(item, round)
    report.samples.push(row)
    writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
    console.log(row.key, round, row.passed, row.reason)
  }
}
