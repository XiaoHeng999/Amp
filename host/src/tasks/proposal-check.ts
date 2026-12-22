import { accumulatorHypothesis } from './accumulator-hypotheses.js'
import { orderHypothesis } from './order-hypotheses.js'
import { repairEvidence, type PublicEvidence } from './repair-evidence.js'
import { checkFeedback } from './check-feedback.js'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appendTaskEvent } from '../storage/task-events.js'

// Only trusted Host callers can supply a checker. Never deserialize a command from a task.
export interface ProposalPolicy {
  target: string
  inputs: readonly string[]
  maxAttempts: number
  check: (source: string, signal?: AbortSignal) => Promise<PublicEvidence & ({passed:true} | {passed:false; diagnostic:string})>
}

export function proposalCheck(db:DatabaseSync, taskId:string, runId:string, policy:ProposalPolicy) {
  if (!policy.target || !Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1 || policy.maxAttempts > 5)
    throw new Error('INVALID_PROPOSAL_POLICY')
  const observe = repairEvidence()
  const remaining = new Set(policy.inputs)
  const seen = new Set<string>()
  let stopped = ''
  let accepted = false
  function active(signal?:AbortSignal) {
    if (signal?.aborted || !db.prepare("SELECT 1 FROM runs WHERE id=? AND status='running'").get(runId))
      throw new Error('RUN_NOT_ACTIVE')
    if (stopped || accepted) throw new Error(stopped || 'ALREADY_CHECKED')
  }
  return {
    get pendingInputs() { return [...remaining] },
    recordRead(path:string) { remaining.delete(path) },
    get reason() { return stopped },
    async validate(path:string, source:string, signal?:AbortSignal) {
      active(signal)
      if (remaining.size) throw new Error('REQUIRED_INPUTS_MISSING')
      if (path !== policy.target) throw new Error('OUTSIDE_CHECK_TARGET')
      const hash = createHash('sha256').update(source).digest('hex')
      if (seen.has(hash)) {
        stopped = 'REPEATED_FAILED_PROPOSAL'
        appendTaskEvent(db,taskId,'check.failed','候选文件与已失败的版本相同，停止重复尝试')
        throw new Error(stopped)
      }
      seen.add(hash)
      const label = `第 ${seen.size}/${policy.maxAttempts} 次验收 · ${hash.slice(0,12)}`
      appendTaskEvent(db,taskId,'check.started',label)
      let result
      let evidence
      try {
        result = await policy.check(source,signal)
        active(signal)
        evidence = observe(result,seen.size)
      }
      catch {
        active(signal)
        stopped = 'CHECK_UNAVAILABLE'
        appendTaskEvent(db,taskId,'check.failed','验收器不可用，已停止提交')
        throw new Error(stopped)
      }
      active(signal)
      if (evidence) appendTaskEvent(db,taskId,'check.evidence',JSON.stringify(evidence.summary))
      if (result.passed === true) {
        accepted = true
        appendTaskEvent(db,taskId,'check.passed',label + ' 通过，仍需审批')
        return
      }
      if (seen.size >= policy.maxAttempts) stopped = 'CHECK_ATTEMPTS_EXHAUSTED'
      const diagnostic = result.diagnostic.slice(0,600)
      appendTaskEvent(db,taskId,'check.failed',label + ' 未通过 · ' + diagnostic)
      if (stopped) throw new Error(stopped)
      const hypothesis=result.publicTests && (orderHypothesis(result.publicTests) ?? accumulatorHypothesis(result.publicTests))
      throw new Error(checkFeedback(result.diagnostic)+(evidence?.hint??'')+(hypothesis?' '+hypothesis:''))
    }
  }
}
