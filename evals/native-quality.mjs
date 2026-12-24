import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {duplicates,fingerprint,structure} from './native-duplicates.mjs'
import {lineage,sources} from './native-lineage.mjs'
import {save} from './recovery-suite.mjs'
import {splits} from './agent-prompts.mjs'

function coverage(rows) {
  const distinct=key=>new Set(rows.map(key)).size
  return {pairs:rows.length,sources:distinct(r=>r.provenance.sourceDigest),structures:distinct(structure),
    parameters:distinct(r=>fingerprint(r.provenance.params)),
    distinctGoals:distinct(r=>fingerprint([structure(r),r.provenance.params])),
    profiles:distinct(r=>r.profile),errorTypes:distinctErrors(rows)}
}
function distinctErrors(rows) {
  return Object.fromEntries([...Map.groupBy(rows.flatMap(r=>r.errors),e=>e.code)].map(([code,g])=>[code,g.length]))
}

export function assess(rows,catalog,strict=false) {
  if (!rows.length) throw Error('EMPTY_DATASET')
  const {unique,removed,near}=duplicates(rows)
  const issues=lineage(unique,catalog)
  const crossing=near.filter(g=>g.splits.length>1)
  const domains=Object.fromEntries(['pcb','blender'].map(domain=>{
    const group=unique.filter(r=>r.domain===domain)
    const bySplit=Object.fromEntries(splits.map(split=>[split,coverage(group.filter(r=>r.split===split))]))
    return [domain,{...coverage(group),bySplit}]
  }))
  const report={version:'amp.native.quality.v1',strict,input:rows.length,retained:unique.length,
    removed,issues,near,crossSplitNearGroups:crossing.length,domains,
    passed:issues.length===0&&(!strict||!crossing.length)}
  return {report,unique}
}

if (import.meta.main) {
  const [base,file,out,flag,...extra]=process.argv.slice(2)
  if (!out||extra.length||(flag!==undefined&&flag!=='--strict'))
    throw Error('Usage: native-quality.mjs SPLIT_ROOT PAIRS_JSONL NEW_DIR [--strict]')
  const raw=readFileSync(file,'utf8').trimEnd()
  const rows=raw?raw.split('\n').map(JSON.parse):[]
  const {report,unique}=assess(rows,sources(base),flag==='--strict')
  mkdirSync(out)
  save(join(out,'quality.json'),report)
  console.table(Object.entries(report.domains).map(([domain,{pairs,sources,structures,parameters,distinctGoals}])=>
    ({domain,pairs,sources,structures,parameters,distinctGoals})))
  console.log({issues:report.issues.length,crossSplitNearGroups:report.crossSplitNearGroups,passed:report.passed})
  if (!report.passed) process.exitCode=1
  else writeFileSync(join(out,'deduplicated.jsonl'),unique.map(r=>JSON.stringify(r)+'\n').join(''),{flag:'wx'})
}
