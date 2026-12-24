import {overview} from './comparison-index.mjs'
import assert from 'node:assert/strict'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {plan} from './control-matrix.mjs'
import {analyzeRun,summarize} from './control-metrics.mjs'
import {render} from './control-report.mjs'
import {save} from './recovery-suite.mjs'

export function counts(rows) {
  const suffix=r=>r.history.slice(r.failedTurn)
  const actions=rows.flatMap(suffix)
  const calls=actions.filter(h=>h.request.op==='call')
  const usage=rows.flatMap(r=>r.usage??[])
  const tokens=k=>usage.length&&usage.every(u=>Number.isSafeInteger(u[k]))?
    usage.reduce((s,u)=>s+u[k],0):null
  return {total:rows.length,passed:rows.filter(r=>r.passed).length,errors:rows.filter(r=>r.error).length,
    noCall:rows.filter(r=>!r.error&&!suffix(r).some(h=>h.request.op==='call')).length,
    lookups:actions.filter(h=>h.request.op==='describe').length,calls:calls.length,
    accepted:calls.filter(h=>h.response.ok).length,requests:usage.length,
    prompt:tokens('prompt'),completion:tokens('completion')}
}

// An error remains in the denominator, with its own count for interpretation.
export function paired(left,right) {
  assert.equal(left.dataset,right.dataset,'UNPAIRED_DATASET')
  const index=new Map(right.rows.map(r=>[r.key,r]))
  assert.ok(index.size===right.rows.length&&index.size===left.rows.length,'UNPAIRED_COUNT')
  const result={both:0,leftOnly:0,rightOnly:0,neither:0,errors:0,changed:[]}
  for (const row of left.rows) {
    const other=index.get(row.key)
    assert.ok(other&&other.id===row.id,'UNPAIRED_TASK')
    index.delete(row.key)
    if (row.error||other.error) result.errors++
    const status=row.passed?(other.passed?'both':'leftOnly'):(other.passed?'rightOnly':'neither')
    result[status]++
    if (row.passed!==other.passed) result.changed.push({id:row.id,status})
  }
  return result
}

// Across corpora the task IDs differ. Equal domain weights remove the mix effect.
export function contrasts(results) {
  const output=[]
  const rate=g=>g.passed/g.total
  for (const [i,left] of results.entries()) for (const right of results.slice(i+1)) {
    if (left.client!==right.client||left.strategy!==right.strategy||left.group===right.group) continue
    const domains=Object.keys(left.domains).filter(d=>Object.hasOwn(right.domains,d))
    if (!domains.length) continue
    const domainDelta=Object.fromEntries(domains.map(d=>[d,rate(right.domains[d])-rate(left.domains[d])]))
    const mean=r=>domains.reduce((sum,d)=>sum+rate(r.domains[d]),0)/domains.length
    output.push({left:left.dir,right:right.dir,errors:left.errors+right.errors,
      leftMacro:mean(left),rightMacro:mean(right),macroDelta:mean(right)-mean(left),domainDelta})
  }
  return output
}

export function compare(config,root,out) {
  const reports=new Map(),results=[],pairs=[]
  for (const {dir,config:c} of plan(config)) {
    const {client,strategy,name}=c
    const folder=join(root,dir)
    const meta=JSON.parse(readFileSync(join(folder,'summary.json')))
    assert.equal(meta.selector,c.selector??'all','SELECTOR_CHANGED')
    assert.equal(meta.release?.pin,c.pin,'PIN_CHANGED')
    const report=analyzeRun(c.input,folder,client.model+' · '+strategy+' · '+name)
    assert.deepEqual(report.inference,{name:client.name,model:client.model,toolChoice:client.toolChoice??'auto',
      stopRejectedLoops:client.stopRejectedLoops??false,mode:strategy==='full'?'full':'progressive',
      disclosure:strategy==='preview'?'preview':'catalog',maxTokens:client.maxTokens??512},'CONFIG_CHANGED')
    const {rows,dataset,episodes}=report
    const domains=Object.fromEntries([...Map.groupBy(rows,r=>r.domain)].map(([d,g])=>[d,counts(g)]))
    for (const prev of results) if (prev.group===name) {
      const diff=paired(reports.get(prev.dir),report)
      if (prev.strategy===strategy||prev.client===client.name)
        pairs.push({left:prev.dir,right:dir,...diff})
    }
    results.push({dir,group:name,client:client.name,model:client.model,strategy,dataset,episodes,
      ...counts(rows),domains,failures:summarize(rows).failures})
    reports.set(dir,report)
  }
  mkdirSync(out)
  const result={version:'amp.comparison.v1',results,pairs,contrasts:contrasts(results)}
  save(join(out,'comparison.json'),result)
  writeFileSync(join(out,'index.html'),overview(result),{flag:'wx'})
  for (const group of config.datasets) {
    const selected=results.filter(r=>r.group===group.name).map(r=>reports.get(r.dir))
    writeFileSync(join(out,group.name+'.html'),render(selected),{flag:'wx'})
  }
  return result
}
if (import.meta.main) {
  const [file,root,out]=process.argv.slice(2)
  const {results}=compare(JSON.parse(readFileSync(file)),root,out)
  console.table(results.map(({dir,total,passed,errors,noCall,lookups,calls,accepted,prompt,completion})=>
    ({dir,total,passed,errors,noCall,lookups,calls,accepted,prompt,completion})))
}
