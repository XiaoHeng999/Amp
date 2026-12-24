import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {combined} from './agent-combined.mjs'
import {benchmark} from './agent-session.mjs'
import {catalog,quarantine,auditOverlap} from './agent-overlap.mjs'
import {inspectRun,release} from './agent-release.mjs'
import {compare} from './agent-pairs.mjs'
import {attribution} from './agent-attribution.mjs'
import {prepareScenes,balancedFactory} from './blender-replacements.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

export function checkCoverage(rows,items) {
  const ids=new Set(rows.map(r=>r.id))
  if (ids.size!==items.size||rows.length!==items.size||[...items.keys()].some(id=>!ids.has(id)))
    throw Error('INCOMPLETE_CATALOG')
  if (rows.some(r=>!r.passed)) throw Error('BASELINE_FAILED')
}

export function validatePairs(rows,items) {
  const report=auditOverlap(rows,items,true).report
  const pairs=compare(rows)
  if (!report.passed||report.removed.length) throw Error('OVERLAP_GATE_FAILED')
  if (pairs.overall.other||pairs.overall.tasks!==items.size) throw Error('PAIR_GATE_FAILED')
  return pairs
}

// Only the last manifest marks a completed build. Failed runs stay available for inspection.
export async function build(inputs,out,version,screen) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error('INVALID_VERSION')
  mkdirSync(out)
  const file=name=>join(out,name)
  const items=catalog(inputs.base,inputs.groups,inputs.composite)
  if (!screen) {
    screen=file('screen')
    await combined(inputs,screen)
  }
  const baseline=inspectRun(screen)
  if (baseline.manifest.policy!=='scripted-direct') throw Error('EXPECTED_DIRECT_SCREEN')
  checkCoverage(baseline.rows,items)
  const initial=quarantine(baseline.rows,items).report
  save(file('screening.json'),initial)
  if (!initial.passed) throw Error('SOURCE_GATE_FAILED')
  const scenes=file('scenes')
  const entries=prepareScenes(scenes,items,initial.quarantined)
  const factory=balancedFactory(benchmark,scenes,entries)
  for (const {entry,source,provenance} of entries) {
    items.delete(provenance.replaces)
    items.set(entry.id,source)
  }
  const pins={},rows=[]
  for (const name of ['direct','recover']) {
    const root=file(name)
    await combined(inputs,root,{factory,recover:name==='recover'})
    const run=inspectRun(root)
    checkCoverage(run.rows,items)
    pins[name]=release(root,version)
    rows.push(...run.rows)
    save(join(root,'feedback.json'),attribution(run.rows))
  }
  save(file('overlap.json'),auditOverlap(rows,items,true).report)
  const pairs=validatePairs(rows,items)
  save(file('pairs.json'),pairs)
  const jsonl=rows.map(r=>JSON.stringify(r)+'\n').join('')
  writeFileSync(file('episodes.jsonl'),jsonl,{flag:'wx'})
  const manifest={schema:'amp.agent.build.v1',version,screen:baseline.manifest.sha256,
    replacements:entries.length,rows:rows.length,sha256:digest(jsonl),metrics:pairs.overall,pins}
  save(file('manifest.json'),manifest)
  return manifest
}

if (import.meta.main) {
  const [base,groups,composite,out,version,screen]=process.argv.slice(2)
  if (!version) throw Error('Usage: agent-build.mjs SPLITS GROUPS COMPOSITE NEW_DIR VERSION [DIRECT_SCREEN]')
  console.log((await build({base,groups,composite},out,version,screen)).metrics)
}
