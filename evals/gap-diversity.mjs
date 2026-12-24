import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {readBatch,writeBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {save} from './recovery-suite.mjs'
import {version} from './control-dataset.mjs'
import {audit} from './control-quality.mjs'

const source=r=>r.source??r.provenance.sourceDigest
const identity=r=>fingerprint([r.domain,source(r),r.initial.instruction])
const count=(rows,key)=>Object.fromEntries([...Map.groupBy(rows,key)].map(([k,g])=>[k,g.length]))

// Preserve the requested displacement and material goal, but ignore incidental revisions
// and coordinates of injected mistakes. Quantize Blender probe noise to a micrometre.
export function family(row) {
  const steps=row.trials[2].history.map(({request:{name,args},response})=>[
    name,response.code??null,args.file??null,args.field??null,args.state??null,args.frame??null
  ])
  const goals=row.trials[0].history.filter(h=>h.request.name.startsWith('plan_')).map(({request:{name,args}})=>
    [name,args.meters?{...args,meters:args.meters.map(v=>Number(v.toFixed(6)))}:args])
  return fingerprint([row.domain,steps,goals])
}

export function diversity(rows,baseline) {
  const previous=new Set(baseline.map(identity))
  const sources=Map.groupBy(baseline,r=>fingerprint([r.domain,source(r)]))
  const cases=rows.map(r=>{
    const [direct,,recover]=r.trials
    const related=sources.get(fingerprint([r.domain,source(r)]))??[]
    return {id:r.id,domain:r.domain,family:family(r),sameInput:previous.has(identity(r)),
      sourceSplits:[...new Set(related.map(t=>t.split))],
      extraTurns:recover.history.length-direct.history.length,remaining:r.initial.limit-recover.history.length,
      rejectionCount:recover.history.filter(h=>!h.response.ok).length}
  })
  const summarize=group=>({tasks:group.length,families:new Set(group.map(r=>r.family)).size,
    reusedSource:group.filter(r=>r.sourceSplits.length).length,sameInput:group.filter(r=>r.sameInput).length,
    extraTurns:count(group,r=>r.extraTurns),remaining:count(group,r=>r.remaining),
    rejections:count(group,r=>r.rejectionCount)})
  const groups=Map.groupBy(cases,r=>r.family)
  const representatives=[...groups.values()].map(g=>g.map(r=>r.id).sort()[0]).sort()
  return {version:'amp.gap.diversity.v1',dataset:fingerprint(rows),baseline:fingerprint(baseline),
    overall:summarize(cases),domains:Object.fromEntries([...Map.groupBy(cases,r=>r.domain)].map(([k,g])=>[k,summarize(g)])),
    representatives,cases}
}

export function screenGaps(root,base,out) {
  const rows=readBatch(join(root,'dataset'),'controls','amp.gap.control.v1')
  const check=JSON.parse(readFileSync(join(root,'audit.json')))
  if (check.version!=='amp.gap.audit.v1'||check.dataset!==fingerprint(rows)) throw Error('AUDIT_CHANGED')
  const baseline=readBatch(base,'tasks',version)
  audit(baseline)
  const report=diversity(rows,baseline)
  const index=new Map(rows.map(r=>[r.id,r]))
  writeBatch(out,'controls','amp.gap.control.v1',report.representatives.map(id=>index.get(id)),
    {parent:report.dataset,trials:report.representatives.length*3})
  save(join(out,'diversity.json'),report)
  return report.overall
}
if (import.meta.main) console.log(screenGaps(...process.argv.slice(2)))
