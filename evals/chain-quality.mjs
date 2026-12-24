import {isDeepStrictEqual} from 'node:util'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {challenge} from './search-chain.mjs'
import {readBatch,writeBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {splits} from './agent-prompts.mjs'
import {save} from './recovery-suite.mjs'

export function screen(rows) {
  const groups=Map.groupBy(rows,r=>r.seed)
  const seen=new Map(),kept=[],duplicates=[]
  for (const seed of [...groups.keys()].sort((a,b)=>a-b)) {
    const group=groups.get(seed)
    if (group.length!==4||new Set(group.map(r=>[r.hop,r.trap].join())).size!==4)
      throw Error('INCOMPLETE_CONTROLS')
    // Rotate blocks of three, keeping the three answer states balanced over nine seeds.
    const split=splits[Math.floor(seed/3)%3]
    for (const row of group.toSorted((a,b)=>a.hop-b.hop||Number(a.trap)-Number(b.trap))) {
      const {hop,trap,task,key}=row
      if (!isDeepStrictEqual(row,challenge(seed,hop,trap))) throw Error('REPLAY_MISMATCH')
      const identity=fingerprint([task.instruction,task.docs])
      const prior=seen.get(identity)
      if (prior) {
        if (prior.seed!==seed||trap||prior.trap) throw Error('TASK_COLLISION')
        duplicates.push({key,kept:prior.key,split})
        continue
      }
      seen.set(identity,row)
      kept.push({row,split,level:trap?'decoy_'+hop:'plain'})
    }
  }
  return {kept,duplicates}
}

export function publishChains(input,out) {
  const rows=readBatch(input,'chains','amp.chain.v1')
  const {kept,duplicates}=screen(rows)
  const partitions=Map.groupBy(kept,r=>r.split)
  if (partitions.size!==splits.length) throw Error('EMPTY_SPLIT')
  mkdirSync(out)
  const summary={input:rows.length,unique:kept.length,duplicates,partitions:{}}
  for (const [split,items] of partitions) {
    const counts=fn=>Object.fromEntries([...Map.groupBy(items,fn)].map(([k,g])=>[k,g.length]))
    summary.partitions[split]=writeBatch(join(out,split),'chains','amp.chain.v1',items.map(i=>i.row),
      {levels:counts(i=>i.level),states:counts(i=>i.row.task.answer.state)})
  }
  save(join(out,'quality.json'),summary)
  return summary
}

if (import.meta.main) console.log(publishChains(...process.argv.slice(2)).partitions)
