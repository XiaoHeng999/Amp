import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {sources} from './native-lineage.mjs'
import {syntheticSuite} from './native-synthesis.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {playFaults} from './native-faults.mjs'
import {pairRuns} from './native-pairs.mjs'
import {assess} from './native-quality.mjs'
import {save} from './recovery-suite.mjs'

// Reserve disjoint windows of the 16-slot permutation for each domain and split.
export function allocation(catalog,seed,count) {
  if (!Number.isSafeInteger(seed)||seed<0||!Number.isInteger(count)||count<1||count>5)
    throw Error('INVALID_ALLOCATION')
  const starts=new Map()
  for (const group of Map.groupBy(catalog,c=>c.entry.domain).values()) {
    const partitions=Map.groupBy(group,c=>c.split)
    const width=Math.floor(16/partitions.size)
    if (count>width) throw Error('INSUFFICIENT_SLOTS')
    let offset=0
    for (const [,items] of [...partitions].sort(([a],[b])=>a.localeCompare(b))) {
      items.sort((a,b)=>a.entry.id.localeCompare(b.entry.id))
      for (const [i,{entry,split}] of items.entries()) {
        const slot=offset+(i*count)%(Math.floor(width/count)*count)
        starts.set(split+'/'+entry.id,(seed%16+7*slot)%16)
      }
      offset+=width
    }
  }
  return (entry,split)=>starts.get(split+'/'+entry.id)
}

if (import.meta.main) {
  const [base,out,start,n]=process.argv.slice(2)
  if (!n) throw Error('Usage: native-isolated.mjs SPLIT_ROOT NEW_DIR SEED COUNT')
  const catalog=sources(base),seed=Number(start),count=Number(n)
  const factory=syntheticSuite(allocation(catalog,seed,count),count)
  mkdirSync(out)
  save(join(out,'config.json'),{seed,count,version:'native-isolated-v1'})
  const direct=join(out,'direct'),chain=join(out,'chain')
  await runInteractive(base,direct,{factory})
  await runInteractive(base,chain,{factory,policy:api=>playFaults(api,'chain'),policyName:'native-fault-chain'})
  const {report,unique}=assess(pairRuns(direct,chain),catalog,true)
  save(join(out,'quality.json'),report)
  console.log({passed:report.passed,pairs:unique.length,crossSplitNearGroups:report.crossSplitNearGroups})
  if (!report.passed) process.exitCode=1
  else writeFileSync(join(out,'pairs.jsonl'),unique.map(row=>JSON.stringify(row)+'\n').join(''),{flag:'wx'})
}
