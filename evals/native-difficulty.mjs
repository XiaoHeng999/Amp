import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {runInteractive} from './interactive-benchmark.mjs'
import {playFaults} from './native-faults.mjs'
import {syntheticSuite} from './native-synthesis.mjs'
import {pairRuns} from './native-pairs.mjs'
import {save} from './recovery-suite.mjs'

export const levels=[
  {level:0,profile:'direct',errors:0,replans:0},
  {level:1,profile:'target',errors:1,replans:0},
  {level:2,profile:'stale',errors:1,replans:1},
  {level:3,profile:'chain',errors:4,replans:1}
]

export function measure(history,spec) {
  const calls=history.filter(e=>e.request.op==='call')
  const errors=calls.filter(e=>!e.response.ok).length
  const replans=calls.filter(e=>e.request.name.startsWith('plan_')&&e.response.ok).length-1
  if (errors!==spec.errors||replans!==spec.replans) throw Error('LEVEL_MISMATCH')
  return {turns:history.length,calls:calls.length,errors,replans}
}

// Require identical inputs and verified outcomes before comparing interaction costs.
export function compareLevels(direct,target,stale,chain) {
  const rows=[]
  for (const [i,path] of [target,stale,chain].entries()) {
    const spec=levels[i+1]
    for (const pair of pairRuns(direct,path)) {
      if (pair.profile!==spec.profile) throw Error('PROFILE_MISMATCH')
      const {id,domain,split}=pair
      const add=(level,history)=>rows.push({id,domain,split,level:level.level,...measure(history,level)})
      if (!i) add(levels[0],pair.direct)
      add(spec,pair.recovery)
    }
  }
  const summary=levels.map(spec=>{
    const group=rows.filter(r=>r.level===spec.level)
    const total=key=>group.reduce((sum,r)=>sum+r[key],0)
    return {...spec,tasks:group.length,turns:total('turns'),calls:total('calls'),
      meanTurns:total('turns')/group.length}
  })
  return {version:'amp.native.difficulty.v1',summary,rows}
}

if (import.meta.main) {
  const [command,...args]=process.argv.slice(2)
  let paths,out
  if (command==='run'&&args.length===4) {
    const [base,root,seed,count]=args
    mkdirSync(root)
    paths=[]
    for (const {level,profile} of levels) {
      const dir=join(root,profile)
      paths.push(dir)
      const policy=level?api=>playFaults(api,profile):undefined
      const result=await runInteractive(base,dir,{factory:syntheticSuite(Number(seed),Number(count)),
        policy,policyName:'native-fault-'+profile})
      if (result.overall.total!==result.overall.passed) throw Error('INCOMPLETE_LEVEL_'+level)
    }
    out=join(root,'difficulty.json')
  } else if (command==='compare'&&args.length===5) {
    out=args.pop()
    paths=args
  } else throw Error('Use run SPLIT_ROOT NEW_DIR SEED COUNT or compare DIRECT TARGET STALE CHAIN NEW_JSON')
  const report=compareLevels(...paths)
  save(out,report)
  console.table(report.summary)
}
