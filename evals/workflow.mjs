// Scripted Host actions. Expected paths belong only to the evaluator.
import {isDeepStrictEqual} from 'node:util'
import {digest} from './read-dataset.mjs'

export function validateWorkflow(task) {
  if (task.version!=='amp.workflow.v1'||!task.id||!task.instruction?.trim()||
      !/^[a-f0-9]{64}$/.test(task.sourceDigest)||!Array.isArray(task.steps)||!task.steps.length) {
    throw Error('INVALID_WORKFLOW')
  }
  const seen=new Set()
  for (const {id,tool,needs} of task.steps) {
    if (typeof id!=='string'||!id||seen.has(id)||typeof tool!=='string'||!tool||
        !Array.isArray(needs)||new Set(needs).size!==needs.length||needs.some(key=>!seen.has(key))) {
      throw Error('INVALID_DEPENDENCY')
    }
    seen.add(id)
  }
  return digest(JSON.stringify(task))
}

export function recorder(task) {
  const trace={version:'amp.trace.v1',taskDigest:validateWorkflow(task),calls:[]}
  const done=new Set()
  async function call(id,args,run) {
    const step=task.steps.find(s=>s.id===id)
    if (!step||done.has(id)||step.needs.some(key=>!done.has(key))) throw Error('INVALID_CALL_ORDER')
    const row={id,tool:step.tool,args:structuredClone(args)}
    trace.calls.push(row)
    const start=performance.now()
    try {
      const result=await run()
      row.observation=structuredClone(result)
      done.add(id)
      return result
    } catch(error) {
      row.error=error.message
      throw error
    } finally {row.elapsedMs=performance.now()-start}
  }
  return {trace,call}
}

export function verifyTrace(task,trace,expected) {
  if (trace.version!=='amp.trace.v1'||trace.taskDigest!==validateWorkflow(task)) return 'binding'
  if (!Array.isArray(trace.calls)||!expected.length||trace.calls.length!==expected.length) return 'length'
  const seen=new Set()
  for (const [i,call] of trace.calls.entries()) {
    const ref=expected[i]
    const step=task.steps.find(s=>s.id===call.id)
    if (!step||seen.has(call.id)||step.needs.some(k=>!seen.has(k))||call.id!==ref.id) return 'order'
    if (call.tool!==step.tool) return 'tool'
    if (!isDeepStrictEqual(call.args,ref.args)) return 'arguments'
    if (call.error!==undefined||!Number.isFinite(call.elapsedMs)||call.elapsedMs<0||
        !Object.hasOwn(call,'observation')||!isDeepStrictEqual(call.observation,ref.observation)) return 'observation'
    seen.add(call.id)
  }
  return 'passed'
}
