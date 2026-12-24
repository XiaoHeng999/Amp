import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {benchmark} from './agent-session.mjs'
import {splits} from './agent-prompts.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {exportDataset} from './agent-dataset.mjs'
import {render} from './episode-report.mjs'
import {save} from './recovery-suite.mjs'

export async function combined({base,groups,composite},out,{mode='progressive',recover=false,policy,policyName,factory=benchmark}={}) {
  if (!['full','progressive'].includes(mode)) throw Error('INVALID_MODE')
  const roots={groups,composite}
  const partitions=[...splits,'groups','composite']
  const report=await runInteractive(base,out,{mode,recover,policy,policyName,partitions,
    factory:(root,split)=>factory(roots[split]??root,split)})
  const manifest=exportDataset(out,join(out,'episodes.jsonl'))
  save(join(out,'manifest.json'),{...manifest,version:'amp.agent.episode.v1',partitions,mode,policy:report.policy})
  writeFileSync(join(out,'index.html'),render(out),{flag:'wx'})
  return report
}

if (import.meta.main) {
  const [base,groups,composite,out,variant='direct',mode]=process.argv.slice(2)
  if (!out||!['direct','recover'].includes(variant))
    throw Error('Usage: agent-combined.mjs SPLITS GROUPS COMPOSITE NEW_DIR [direct|recover] [progressive|full]')
  const report=await combined({base,groups,composite},out,{mode,recover:variant==='recover'})
  console.table(report.byDomain)
  console.log(report.overall)
  if (report.overall.passed!==report.overall.total) process.exitCode=1
}
