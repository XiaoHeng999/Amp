// Opt-in real DeepSeek checks. Never writes credentials or provider error bodies.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createModels } from '../host/node_modules/@earendil-works/pi-ai/dist/models.js'
import { deepseekProvider } from '../host/node_modules/@earendil-works/pi-ai/dist/providers/deepseek.js'

const modelId = process.env.AMP_REAL_MODEL_ID || 'deepseek-flash'
const key = process.env.DEEPSEEK_API_KEY
if (!key || !process.env.AMP_EVAL_EVIDENCE) throw new Error('Set DEEPSEEK_API_KEY and AMP_EVAL_EVIDENCE')
const models = createModels()
models.setProvider(deepseekProvider())
const model = models.getModel('deepseek', modelId)
if (!model) throw new Error('MODEL_NOT_FOUND')
const rows = []
const user = content => ({ role: 'user', content, timestamp: Date.now() })
async function request(messages, apiKey = key) {
  const events = []
  const stream = models.streamSimple(model, { messages }, { apiKey, maxTokens: 256, maxRetries: 0, timeoutMs: 30000 })
  for await (const event of stream) events.push(event.type === 'text_delta' ? { type: event.type, delta: event.delta } : { type: event.type })
  const message = await stream.result()
  return { message, events, text: message.content.filter(part => part.type === 'text').map(part => part.text).join('') }
}
async function check(id, fn) {
  const start = performance.now()
  const row = { id, provider: 'deepseek', model: modelId }
  try { Object.assign(row, await fn(), { status: 'PASS' }) }
  catch { row.status = 'FAIL'; process.exitCode = 1 }
  row.ms = Math.round(performance.now() - start)
  rows.push(row)
  writeFileSync(process.env.AMP_EVAL_EVIDENCE + '/deepseek-capabilities.json', JSON.stringify(rows, null, 2))
  console.log(id, row.status)
}
await check('LLM-001/002/004/010', async () => {
  const r = await request([user('请只输出这四个字：春夏秋冬')])
  assert.equal(r.message.stopReason, 'stop')
  assert.equal(r.message.model, modelId)
  assert.equal(r.text.trim(), '春夏秋冬')
  assert.equal(r.events[0].type, 'start')
  assert.equal(r.events.at(-1).type, 'done')
  assert.equal(r.events.filter(e => e.type === 'text_delta').map(e => e.delta).join(''), r.text)
  assert.ok(r.message.usage.input > 0 && r.message.usage.output > 0)
  return { textDeltas: r.events.filter(e => e.type === 'text_delta').length, inputTokens: r.message.usage.input, outputTokens: r.message.usage.output, responseModel: r.message.responseModel ?? null }
})
await check('LLM-003/005', async () => {
  const first = await request([user('Remember the codeword is COBALT. Reply only OK.')])
  assert.equal(first.message.stopReason, 'stop')
  const second = await request([user('Remember the codeword is COBALT. Reply only OK.'), first.message, user('What was the codeword? Reply only with the codeword.')])
  assert.equal(second.text.trim(), 'COBALT')
  return { inputTokens: first.message.usage.input + second.message.usage.input, outputTokens: first.message.usage.output + second.message.usage.output }
})
await check('LLM-006', async () => {
  const r = await request([user('Return only JSON, with exactly these fields and values: {"name":"Amp","count":3,"ready":true}. No markdown.')])
  assert.deepEqual(JSON.parse(r.text), { name: 'Amp', count: 3, ready: true })
  return { inputTokens: r.message.usage.input, outputTokens: r.message.usage.output }
})
await check('LLM-012', async () => {
  const r = await request([user('Reply OK.')], 'invalid-amp-test-key')
  assert.equal(r.message.stopReason, 'error')
  assert.ok(!r.events.some(e => e.type === 'done'))
  return { stopReason: r.message.stopReason }
})
