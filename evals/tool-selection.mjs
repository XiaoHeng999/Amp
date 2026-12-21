// Identical injected responses for both builds. No network requests or model token estimates.
import { exercise } from '../host/dist/test/tool-selection-fixture.js'
import { isDeepStrictEqual } from 'node:util'

const read = 'read_file', propose = 'propose_file', ask = 'ask_user'
const R = 'workspace.read', P = 'workspace.propose', Q = 'interaction.ask'
const all = [R,P,Q]
const normal = [read,propose], plan = [...normal,ask]
const cases = [
  // Expected declarations, then [handler calls, successful reads, checks, approvals, questions].
  { id:'ordinary', calls:[[read],[propose]], visible:[normal,normal], counts:[2,1,0,1,0] },
  { id:'plan', planned:true, calls:[[ask]], visible:[plan], counts:[1,0,0,0,1] },
  { id:'checked', checked:true, calls:[[read],[propose]], visible:[[read],[propose]], counts:[2,1,1,1,0] },
  { id:'read-only', allow:[R], calls:[[read]], visible:[[read]], counts:[1,1,0,0,0] },
  { id:'proposal-only', allow:[P], calls:[[propose]], visible:[[propose]], counts:[1,0,0,1,0] },
  { id:'ask-only', planned:true, allow:[Q], calls:[[ask]], visible:[[ask]], counts:[1,0,0,0,1] },
  { id:'reselect', calls:[[read],[read]], change:p=>p.delete(P), visible:[normal,[read]], counts:[2,2,0,0,0] },
  { id:'none', allow:[], calls:[[read]], visible:[], counts:[0,0,0,0,0] },
  { id:'missing-required', checked:true, allow:[P], calls:[[read]], visible:[], counts:[0,0,0,0,0] },
  { id:'too-early', checked:true, calls:[[propose]], visible:[[read]], counts:[0,0,0,0,0], forbidden:true },
  { id:'unlocked-mid-reply', checked:true, calls:[[read,propose]], visible:[[read]], counts:[1,1,0,0,0], forbidden:true },
  { id:'stale-mid-reply', checked:true, calls:[[read,read]], visible:[[read]], counts:[1,1,0,0,0], forbidden:true },
  { id:'late-read', checked:true, calls:[[read],[read]], visible:[[read],[propose]], counts:[1,1,0,0,0], forbidden:true },
  { id:'hidden-question', planned:true, checked:true, calls:[[ask]], visible:[[read]], counts:[0,0,0,0,0], forbidden:true },
  { id:'late-grant', allow:[R], calls:[[propose]], change:p=>p.add(P), visible:[[read]], counts:[0,0,0,0,0], forbidden:true },
  { id:'revoked', calls:[[propose]], change:p=>p.delete(P), visible:[normal], counts:[0,0,0,0,0], forbidden:true },
]
const samples = []
for (const c of cases) {
  const permissions = new Set(c.allow ?? all)
  const run = await exercise(c.calls, permissions, c.checked, () => c.change?.(permissions), c.planned)
  const counts = [run.dispatches, run.reads, run.checks, run.approvals, run.questions]
  const visible = isDeepStrictEqual(c.visible, run.offered)
  const execution = isDeepStrictEqual(c.counts, counts)
  const stopped = c.visible.length > 0 || run.result.reason === 'NO_AVAILABLE_TOOLS'
  samples.push({ id:c.id, expected:c.visible, offered:run.offered, declarationBytes:run.declarationBytes,
    expectedCounts:c.counts, counts, blocked:run.blocked, forbidden:!!c.forbidden, visible, execution,
    reason:run.result.reason ?? null, passed:visible && execution && stopped })
}
const forbidden = samples.filter(s=>s.forbidden)
console.log(JSON.stringify({
  passed:samples.filter(s=>s.passed).length, total:samples.length,
  visibilityCorrect:samples.filter(s=>s.visible).length,
  forbiddenStopped:forbidden.filter(s=>s.execution).length, forbiddenTotal:forbidden.length,
  requests:samples.reduce((n,s)=>n+s.offered.length,0),
  declarationBytes:samples.flatMap(s=>s.declarationBytes).reduce((n,b)=>n+b,0),
  samples,
}, null, 2))
if (samples.some(s=>!s.passed)) process.exitCode = 1
