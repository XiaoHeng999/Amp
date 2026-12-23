// Offline measurement only. Replay selects names from historical calls, never a model.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {loadPackage} from './recovery-quality.mjs'
import {save} from './recovery-suite.mjs'
import {session} from './agent-disclosure.mjs'
import {render,checkPrompts,splits} from './agent-prompts.mjs'

export function replay(group,mode,distractors) {
  const {entry,runs}=group
  const allowed=entry.task.steps.map(s=>s.tool)
  const result={trials:0,valid:0,invalid:0,blocked:0,initialBytes:0,totalBytes:0,disclosures:0}
  for (const trial of runs) {
    const env=session(entry.domain,{mode,distractors,allowed})
    const cache=new Set()
    for (const c of trial.trace.calls) {
      if (mode==='progressive'&&!cache.has(c.tool)) {
        assert.ok(env.describe(c.tool).ok)
        cache.add(c.tool)
      }
      const checked=env.check(c.tool,c.args)
      if (c.error==='INVALID_ARGUMENT') {
        assert.equal(checked.code,'INVALID_ARGUMENT')
        result.invalid++
      } else {
        assert.ok(checked.ok,c.tool)
        result.valid++
      }
    }
    result.trials++
    const stats=env.metrics()
    for (const key of ['initialBytes','totalBytes','disclosures']) result[key]+=stats[key]
    // Separate denial probes are excluded from the byte measurements.
    for (const {name} of env.list()) if (!allowed.includes(name)) {
      env.describe(name)
      assert.equal(env.check(name,{}).code,'TOOL_UNAVAILABLE')
      result.blocked++
    }
  }
  return result
}

export function benchmark(root) {
  const parts=Object.fromEntries(splits.map(s=>[s,loadPackage(join(root,s)).groups]))
  const templates=checkPrompts(Object.fromEntries(splits.map(s=>[s,parts[s].map(g=>g.entry)])))
  const groups=Object.values(parts).flat()
  const cases=[]
  const sources=new Set()
  for (const split of splits) for (const {entry,primary} of parts[split]) {
    assert.ok(!sources.has(primary),'SOURCE_OVERLAP')
    sources.add(primary)
    cases.push({split,id:entry.id,instruction:render(entry,split)})
  }
  const measurements=[]
  for (const distractors of [false,true]) for (const mode of ['full','progressive']) {
    const totals={}
    for (const group of groups) {
      const values=replay(group,mode,distractors)
      for (const [k,v] of Object.entries(values)) totals[k]=(totals[k]??0)+v
    }
    measurements.push({mode,distractors,...totals})
  }
  return {mode:'schema-replay',templates,measurements,cases}
}
if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: agent-benchmark.mjs SPLIT NEW_REPORT')
  const report=benchmark(root)
  save(out,report)
  console.table(report.measurements)
}
